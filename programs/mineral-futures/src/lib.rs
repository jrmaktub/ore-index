use anchor_lang::prelude::*;

declare_id!("38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5");

// ─── Constants ──────────────────────────────────────────────────────────────

pub const TAKER_FEE_BPS: u64 = 5; // 0.05% on open AND close
pub const BPS_DENOMINATOR: u64 = 10_000;
pub const MAX_LEVERAGE: u8 = 10;
pub const LIQUIDATOR_REWARD_BPS: u64 = 200; // 2% of the position's collateral
pub const FUNDING_INTERVAL: i64 = 28_800; // 8 hours
pub const MAX_FUNDING_RATE_BPS: i64 = 10; // 0.1% per interval
pub const MIN_COLLATERAL: u64 = 10_000_000; // 0.01 SOL
pub const MAX_PRICE_AGE: i64 = 86_400; // 24 hours. Metals reference prices move slowly.

/// Profit only counts for a price move up to this size (30%). Because profit is
/// capped, the most the pot can ever owe is known in advance, and that is what
/// makes the solvency rule below possible.
pub const MAX_MOVE_BPS: u64 = 3_000;

/// A single oracle update may not move the price by more than this (25%).
pub const MAX_UPDATE_DEVIATION_BPS: u64 = 2_500;

/// How many recent prices are kept on-chain for the chart.
pub const HISTORY_LEN: usize = 64;

// ─── Program ────────────────────────────────────────────────────────────────

#[program]
pub mod mineral_futures {
    use super::*;

    /// Creates a market, its shared pot (vault) and its price history.
    /// The authority starts as the oracle too. Hand the oracle role to a
    /// dedicated key with `set_oracle`.
    pub fn initialize_market(
        ctx: Context<InitializeMarket>,
        commodity: String,
        initial_price: u64,
    ) -> Result<()> {
        require!(commodity.len() <= 16, FuturesError::CommodityNameTooLong);
        require!(initial_price > 0, FuturesError::InvalidPrice);

        let now = Clock::get()?.unix_timestamp;
        let market = &mut ctx.accounts.market;
        let mut commodity_bytes = [0u8; 16];
        let bytes = commodity.as_bytes();
        commodity_bytes[..bytes.len()].copy_from_slice(bytes);

        market.commodity = commodity_bytes;
        market.mark_price = initial_price;
        market.last_price_update = now;
        market.open_interest_long = 0;
        market.open_interest_short = 0;
        market.total_fees_collected = 0;
        market.authority = ctx.accounts.authority.key();
        market.bump = ctx.bumps.market;
        market.vault_bump = ctx.bumps.vault;
        market.funding_rate_cumulative = 0;
        market.last_funding_time = now;
        market.is_paused = false;
        market.oracle = ctx.accounts.authority.key();
        market.notional_long = 0;
        market.notional_short = 0;
        market.max_loss_long = 0;
        market.max_loss_short = 0;

        let history = &mut ctx.accounts.history;
        history.market = market.key();
        history.head = 0;
        history.len = 0;
        push_history(history, now, initial_price);
        Ok(())
    }

    /// Only the oracle key can move the price. Each update is limited in size
    /// and is written to the on-chain price history.
    pub fn update_price(ctx: Context<UpdatePrice>, new_price: u64) -> Result<()> {
        apply_price(&mut ctx.accounts.market, &mut ctx.accounts.history, new_price)
    }

    /// One-time setup for prices delivered by a Chainlink CRE workflow. The admin names the forwarder
    /// program whose reports are accepted.
    pub fn init_report_config(ctx: Context<InitReportConfig>, forwarder_program: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.forwarder_program = forwarder_program;
        Ok(())
    }

    pub fn set_forwarder(ctx: Context<SetForwarder>, forwarder_program: Pubkey) -> Result<()> {
        ctx.accounts.config.forwarder_program = forwarder_program;
        Ok(())
    }

    /// Receives a signed price report from the Chainlink forwarder. The forwarder checks the DON
    /// signatures and then calls this instruction, signing with its program-derived authority.
    pub fn on_report(ctx: Context<OnReport>, _metadata: Vec<u8>, report: Vec<u8>) -> Result<()> {
        let (expected, _) = Pubkey::find_program_address(
            &[b"forwarder", ctx.accounts.forwarder_state.key().as_ref(), crate::ID.as_ref()],
            &ctx.accounts.config.forwarder_program,
        );
        require_keys_eq!(ctx.accounts.forwarder_authority.key(), expected, FuturesError::InvalidForwarder);

        let parsed = PriceReport::try_from_slice(&report).map_err(|_| error!(FuturesError::BadReport))?;
        apply_price(&mut ctx.accounts.market, &mut ctx.accounts.history, parsed.price)?;
        emit!(ReportApplied { market: ctx.accounts.market.key(), report: parsed });
        Ok(())
    }

    pub fn set_oracle(ctx: Context<SetOracle>) -> Result<()> {
        ctx.accounts.market.oracle = ctx.accounts.new_oracle.key();
        Ok(())
    }

    /// Anyone can add SOL to the market's reserve. The reserve is what lets the
    /// pot honour winners when one side of the book is bigger than the other.
    pub fn fund_reserve(ctx: Context<FundReserve>, amount: u64) -> Result<()> {
        require!(amount > 0, FuturesError::NothingToWithdraw);
        anchor_lang::system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                anchor_lang::system_program::Transfer {
                    from: ctx.accounts.funder.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                },
            ),
            amount,
        )
    }

    pub fn open_position(
        ctx: Context<OpenPosition>,
        direction: u8,
        nonce: i64,
        collateral_lamports: u64,
        leverage: u8,
    ) -> Result<()> {
        // Auto-crank funding (free, no bot needed)
        try_apply_funding(&mut ctx.accounts.market)?;

        require!(!ctx.accounts.market.is_paused, FuturesError::MarketPaused);
        require!(direction <= 1, FuturesError::InvalidDirection);
        require!(collateral_lamports >= MIN_COLLATERAL, FuturesError::CollateralTooSmall);
        require!(leverage >= 1 && leverage <= MAX_LEVERAGE, FuturesError::InvalidLeverage);

        let now = Clock::get()?.unix_timestamp;
        require!(
            now - ctx.accounts.market.last_price_update <= MAX_PRICE_AGE,
            FuturesError::StalePrice
        );

        // Collateral goes into the pot.
        anchor_lang::system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                anchor_lang::system_program::Transfer {
                    from: ctx.accounts.trader.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                },
            ),
            collateral_lamports,
        )?;

        let fee = collateral_lamports
            .checked_mul(TAKER_FEE_BPS).unwrap_or(0)
            .checked_div(BPS_DENOMINATOR).unwrap_or(0);
        let net_collateral = collateral_lamports.saturating_sub(fee);

        if fee > 0 {
            **ctx.accounts.vault.to_account_info().try_borrow_mut_lamports()? -= fee;
            **ctx.accounts.authority.to_account_info().try_borrow_mut_lamports()? += fee;
        }

        let notional = net_collateral.saturating_mul(leverage as u64);

        let entry_price = ctx.accounts.market.mark_price;
        let entry_funding = ctx.accounts.market.funding_rate_cumulative;

        let position = &mut ctx.accounts.position;
        position.owner = ctx.accounts.trader.key();
        position.market = ctx.accounts.market.key();
        position.direction = direction;
        position.collateral = net_collateral;
        position.entry_price = entry_price;
        position.opened_at = nonce;
        position.fee_paid = fee;
        position.leverage = leverage;
        position.is_open = true;
        position.bump = ctx.bumps.position;
        position.entry_funding_rate = entry_funding;

        let max_loss = max_loss_at_cap(net_collateral, leverage as u64);
        let market = &mut ctx.accounts.market;
        if direction == 0 {
            market.open_interest_long = market.open_interest_long.saturating_add(net_collateral);
            market.notional_long = market.notional_long.saturating_add(notional);
            market.max_loss_long = market.max_loss_long.saturating_add(max_loss);
        } else {
            market.open_interest_short = market.open_interest_short.saturating_add(net_collateral);
            market.notional_short = market.notional_short.saturating_add(notional);
            market.max_loss_short = market.max_loss_short.saturating_add(max_loss);
        }
        market.total_fees_collected = market.total_fees_collected.saturating_add(fee);

        Ok(())
    }

    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        try_apply_funding(&mut ctx.accounts.market)?;

        let position = &ctx.accounts.position;
        let market = &ctx.accounts.market;

        require!(position.is_open, FuturesError::PositionAlreadyClosed);
        require!(position.owner == ctx.accounts.trader.key(), FuturesError::Unauthorized);

        let collateral = position.collateral;
        let leverage = position.leverage as u64;
        let notional = collateral.saturating_mul(leverage);

        let pnl = calc_pnl(position.direction, market.mark_price, position.entry_price, collateral, leverage);
        let funding = calc_funding_payment(
            position.direction, market.funding_rate_cumulative, position.entry_funding_rate, collateral,
        );
        let total_pnl = pnl.saturating_add(funding);

        // Winners are paid from the pot's payout pool: losses already collected, fees and top-ups.
        // Other traders' collateral is never touched.
        let rent_min = Rent::get()?.minimum_balance(8);
        let pool = free_reserve(
            ctx.accounts.vault.to_account_info().lamports(),
            rent_min,
            market.open_interest_long,
            market.open_interest_short,
        );
        let raw_payout = settle(collateral, total_pnl, pool);

        let close_fee = raw_payout
            .checked_mul(TAKER_FEE_BPS).unwrap_or(0)
            .checked_div(BPS_DENOMINATOR).unwrap_or(0);
        let payout = raw_payout.saturating_sub(close_fee);

        let vault_balance = ctx.accounts.vault.to_account_info().lamports();
        let available = vault_balance.saturating_sub(rent_min);
        let actual_payout = payout.min(available);

        if actual_payout > 0 {
            **ctx.accounts.vault.to_account_info().try_borrow_mut_lamports()? -= actual_payout;
            **ctx.accounts.trader.to_account_info().try_borrow_mut_lamports()? += actual_payout;
        }

        let direction = position.direction;
        let max_loss = max_loss_at_cap(collateral, leverage);
        let market = &mut ctx.accounts.market;
        if direction == 0 {
            market.open_interest_long = market.open_interest_long.saturating_sub(collateral);
            market.notional_long = market.notional_long.saturating_sub(notional);
            market.max_loss_long = market.max_loss_long.saturating_sub(max_loss);
        } else {
            market.open_interest_short = market.open_interest_short.saturating_sub(collateral);
            market.notional_short = market.notional_short.saturating_sub(notional);
            market.max_loss_short = market.max_loss_short.saturating_sub(max_loss);
        }
        market.total_fees_collected = market.total_fees_collected.saturating_add(close_fee);

        ctx.accounts.position.is_open = false;
        Ok(())
    }

    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        try_apply_funding(&mut ctx.accounts.market)?;

        let position = &ctx.accounts.position;
        let market = &ctx.accounts.market;

        require!(position.is_open, FuturesError::PositionAlreadyClosed);

        let collateral = position.collateral;
        let leverage = position.leverage as u64;
        let notional = collateral.saturating_mul(leverage);

        let pnl = calc_pnl(position.direction, market.mark_price, position.entry_price, collateral, leverage);
        let funding = calc_funding_payment(
            position.direction, market.funding_rate_cumulative, position.entry_funding_rate, collateral,
        );
        let total_pnl = pnl.saturating_add(funding);

        let threshold = (collateral as i64)
            .checked_mul(9000).unwrap_or(i64::MAX)
            .checked_div(BPS_DENOMINATOR as i64).unwrap_or(i64::MAX);
        require!(total_pnl <= -threshold, FuturesError::NotLiquidatable);

        let liquidator_reward = collateral
            .checked_mul(LIQUIDATOR_REWARD_BPS).unwrap_or(0)
            .checked_div(BPS_DENOMINATOR).unwrap_or(0);

        let vault_balance = ctx.accounts.vault.to_account_info().lamports();
        let rent_min = Rent::get()?.minimum_balance(8);
        let actual_reward = liquidator_reward.min(vault_balance.saturating_sub(rent_min));

        if actual_reward > 0 {
            **ctx.accounts.vault.to_account_info().try_borrow_mut_lamports()? -= actual_reward;
            **ctx.accounts.liquidator.to_account_info().try_borrow_mut_lamports()? += actual_reward;
        }

        let direction = position.direction;
        let max_loss = max_loss_at_cap(collateral, leverage);
        let market = &mut ctx.accounts.market;
        if direction == 0 {
            market.open_interest_long = market.open_interest_long.saturating_sub(collateral);
            market.notional_long = market.notional_long.saturating_sub(notional);
            market.max_loss_long = market.max_loss_long.saturating_sub(max_loss);
        } else {
            market.open_interest_short = market.open_interest_short.saturating_sub(collateral);
            market.notional_short = market.notional_short.saturating_sub(notional);
            market.max_loss_short = market.max_loss_short.saturating_sub(max_loss);
        }

        ctx.accounts.position.is_open = false;
        Ok(())
    }

    /// Manual funding crank (auto-crank on trades handles it too).
    pub fn apply_funding(ctx: Context<ApplyFunding>) -> Result<()> {
        let market = &mut ctx.accounts.market;
        let now = Clock::get()?.unix_timestamp;
        require!(now - market.last_funding_time >= FUNDING_INTERVAL, FuturesError::FundingTooEarly);
        do_apply_funding(market, now);
        Ok(())
    }

    pub fn pause_market(ctx: Context<PauseMarket>) -> Result<()> {
        ctx.accounts.market.is_paused = true;
        Ok(())
    }

    pub fn unpause_market(ctx: Context<PauseMarket>) -> Result<()> {
        ctx.accounts.market.is_paused = false;
        Ok(())
    }

    /// The authority can only take out reserve that is not needed to back the
    /// open book. Trader collateral can never be withdrawn this way.
    pub fn withdraw_reserve(ctx: Context<WithdrawReserve>, amount: u64) -> Result<()> {
        let market = &ctx.accounts.market;
        let reserve = free_reserve(
            ctx.accounts.vault.to_account_info().lamports(),
            Rent::get()?.minimum_balance(8),
            market.open_interest_long,
            market.open_interest_short,
        );
        let withdrawable = reserve;
        require!(amount > 0 && amount <= withdrawable, FuturesError::NothingToWithdraw);

        **ctx.accounts.vault.to_account_info().try_borrow_mut_lamports()? -= amount;
        **ctx.accounts.authority.to_account_info().try_borrow_mut_lamports()? += amount;
        Ok(())
    }

    pub fn transfer_authority(ctx: Context<TransferAuthority>) -> Result<()> {
        ctx.accounts.market.authority = ctx.accounts.new_authority.key();
        Ok(())
    }

    pub fn close_position_account(_ctx: Context<ClosePositionAccount>) -> Result<()> {
        // Anchor's close constraint handles the lamport transfer
        Ok(())
    }

    /// Creates a long-only 1x grid bot and funds it with `per_grid * count`. The money sits in the
    /// bot account, which only this program can move: to the market pot when a grid buys, and back
    /// to the owner when the owner closes the bot.
    pub fn create_bot(
        ctx: Context<CreateBot>,
        nonce: i64,
        lower: u64,
        upper: u64,
        count: u8,
        per_grid: u64,
    ) -> Result<()> {
        require!(count >= 2 && count as usize <= MAX_GRIDS, FuturesError::BadGrid);
        require!(lower > 0 && upper > lower && upper - lower >= count as u64, FuturesError::BadGrid);
        require!(per_grid >= MIN_COLLATERAL, FuturesError::CollateralTooSmall);

        let deposit = per_grid.checked_mul(count as u64).ok_or(FuturesError::BadGrid)?;
        anchor_lang::system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                anchor_lang::system_program::Transfer {
                    from: ctx.accounts.owner.to_account_info(),
                    to: ctx.accounts.bot.to_account_info(),
                },
            ),
            deposit,
        )?;

        let bot = &mut ctx.accounts.bot;
        bot.owner = ctx.accounts.owner.key();
        bot.market = ctx.accounts.market.key();
        bot.nonce = nonce;
        bot.lower = lower;
        bot.upper = upper;
        bot.count = count;
        bot.per_grid = per_grid;
        bot.bump = ctx.bumps.bot;
        Ok(())
    }

    /// Applies the grid rules at the current oracle price. Anyone can call it: the caller chooses
    /// nothing, and no money can leave the bot except into the market pot.
    pub fn crank_bot(ctx: Context<CrankBot>) -> Result<()> {
        try_apply_funding(&mut ctx.accounts.market)?;
        require!(!ctx.accounts.market.is_paused, FuturesError::MarketPaused);
        let now = Clock::get()?.unix_timestamp;
        require!(now - ctx.accounts.market.last_price_update <= MAX_PRICE_AGE, FuturesError::StalePrice);

        let price = ctx.accounts.market.mark_price;
        let bot_info = ctx.accounts.bot.to_account_info();
        let vault_info = ctx.accounts.vault.to_account_info();
        let fee_info = ctx.accounts.authority.to_account_info();
        let bot_rent = Rent::get()?.minimum_balance(bot_info.data_len());
        let bot = &mut ctx.accounts.bot;
        let market = &mut ctx.accounts.market;

        for i in 0..bot.count as usize {
            let buy = grid_level(bot.lower, bot.upper, bot.count, i);
            let sell = grid_level(bot.lower, bot.upper, bot.count, i + 1);
            let holding = bot.collateral[i] > 0;
            match grid_action(holding, bot.started, price, buy, sell) {
                GridAction::Sell => bot_sell(bot, market, &bot_info, &vault_info, i)?,
                GridAction::Buy => {
                    // A grid is skipped when the bot no longer has enough idle SOL for it.
                    if bot_info.lamports().saturating_sub(bot_rent) < bot.per_grid {
                        continue;
                    }
                    bot_buy(bot, market, &bot_info, &vault_info, &fee_info, i)?;
                }
                GridAction::Hold => {}
            }
        }
        bot.started = true;
        Ok(())
    }

    /// The owner sells every grid at the current price and gets all of the bot's SOL back.
    pub fn close_bot(ctx: Context<CloseBot>) -> Result<()> {
        try_apply_funding(&mut ctx.accounts.market)?;
        let bot_info = ctx.accounts.bot.to_account_info();
        let vault_info = ctx.accounts.vault.to_account_info();
        let bot = &mut ctx.accounts.bot;
        let market = &mut ctx.accounts.market;
        for i in 0..bot.count as usize {
            if bot.collateral[i] > 0 {
                bot_sell(bot, market, &bot_info, &vault_info, i)?;
            }
        }
        // Anchor's close constraint sends the account's lamports to the owner.
        Ok(())
    }
}

// ─── Pure helpers (unit tested below) ───────────────────────────────────────

/// Is `new` within MAX_UPDATE_DEVIATION_BPS of `old`?
fn apply_price(market: &mut Market, history: &mut PriceHistory, new_price: u64) -> Result<()> {
    require!(new_price > 0, FuturesError::InvalidPrice);
    require!(within_deviation(market.mark_price, new_price), FuturesError::PriceJumpTooLarge);
    let now = Clock::get()?.unix_timestamp;
    market.mark_price = new_price;
    market.last_price_update = now;
    push_history(history, now, new_price);
    Ok(())
}

pub fn within_deviation(old: u64, new: u64) -> bool {
    let (old, new) = (old as u128, new as u128);
    let diff = if new > old { new - old } else { old - new };
    diff * BPS_DENOMINATOR as u128 <= old * MAX_UPDATE_DEVIATION_BPS as u128
}

/// Profit or loss of one position. The favourable price move is capped at
/// MAX_MOVE_BPS. The unfavourable move is not capped here: the caller floors
/// the payout at zero.
pub fn calc_pnl(direction: u8, current_price: u64, entry_price: u64, collateral: u64, leverage: u64) -> i64 {
    if entry_price == 0 {
        return 0;
    }
    let cur = current_price as i128;
    let ent = entry_price as i128;
    let diff = if direction == 0 { cur - ent } else { ent - cur };
    let max_gain = ent * MAX_MOVE_BPS as i128 / BPS_DENOMINATOR as i128;
    let diff = diff.min(max_gain);
    let pnl = diff * collateral as i128 * leverage as i128 / ent;
    pnl.clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

/// The most one position can lose if the price moves by MAX_MOVE_BPS against
/// it. A low-leverage position loses only part of its collateral. A
/// high-leverage one loses nearly all of it, but never more than the
/// liquidator's cut leaves behind.
pub fn max_loss_at_cap(collateral: u64, leverage: u64) -> u64 {
    let move_loss_bps = (leverage as u128 * MAX_MOVE_BPS as u128)
        .min((BPS_DENOMINATOR - LIQUIDATOR_REWARD_BPS) as u128);
    (collateral as u128 * move_loss_bps / BPS_DENOMINATOR as u128) as u64
}

/// What a closing trader receives before the closing fee. A loss comes out of collateral. A gain is
/// paid from the payout pool and never more than the pool holds.
pub fn settle(collateral: u64, total_pnl: i64, pool: u64) -> u64 {
    if total_pnl >= 0 {
        collateral.saturating_add((total_pnl as u64).min(pool))
    } else {
        collateral.saturating_sub(total_pnl.unsigned_abs().min(collateral))
    }
}

/// Lamports in the pot that are not trader collateral and not rent.
pub fn free_reserve(vault_lamports: u64, rent_min: u64, oi_long: u64, oi_short: u64) -> u64 {
    vault_lamports
        .saturating_sub(rent_min)
        .saturating_sub(oi_long)
        .saturating_sub(oi_short)
}

pub fn push_history(h: &mut PriceHistory, ts: i64, price: u64) {
    let i = (h.head as usize) % HISTORY_LEN;
    h.points[i] = PricePoint { ts, price };
    h.head = ((i + 1) % HISTORY_LEN) as u8;
    if (h.len as usize) < HISTORY_LEN {
        h.len += 1;
    }
}

/// Auto-crank: silently applies funding if the interval has passed.
fn try_apply_funding(market: &mut Account<Market>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    if now - market.last_funding_time >= FUNDING_INTERVAL {
        do_apply_funding(market, now);
    }
    Ok(())
}

fn do_apply_funding(market: &mut Account<Market>, now: i64) {
    let oi_long = market.open_interest_long as i64;
    let oi_short = market.open_interest_short as i64;
    let total_oi = oi_long + oi_short;

    let rate: i64 = if total_oi > 0 {
        oi_long.saturating_sub(oi_short)
            .saturating_mul(MAX_FUNDING_RATE_BPS)
            .checked_div(total_oi)
            .unwrap_or(0)
    } else {
        0
    };

    market.funding_rate_cumulative = market.funding_rate_cumulative.saturating_add(rate);
    market.last_funding_time = now;
}

fn calc_funding_payment(direction: u8, cumulative: i64, entry_rate: i64, collateral: u64) -> i64 {
    let delta = cumulative - entry_rate;
    let raw = delta
        .saturating_mul(collateral as i64)
        .checked_div(BPS_DENOMINATOR as i64)
        .unwrap_or(0);
    if direction == 0 { -raw } else { raw }
}

// ─── Grid bot ───────────────────────────────────────────────────────────────

pub const MAX_GRIDS: usize = 10;

#[derive(Debug, PartialEq)]
pub enum GridAction {
    Buy,
    Sell,
    Hold,
}

/// Price of grid line `i`, from `lower` (0) to `upper` (count).
pub fn grid_level(lower: u64, upper: u64, count: u8, i: usize) -> u64 {
    lower + ((upper - lower) as u128 * i as u128 / count as u128) as u64
}

/// A grid sells at its upper line and buys at its lower line. On the first run, every grid whose
/// upper line is above the price buys straight away.
pub fn grid_action(holding: bool, started: bool, price: u64, buy: u64, sell: u64) -> GridAction {
    if holding {
        if price >= sell { GridAction::Sell } else { GridAction::Hold }
    } else if price <= buy || (!started && price < sell) {
        GridAction::Buy
    } else {
        GridAction::Hold
    }
}

/// Same bookkeeping as `open_position` for a 1x long, paid from the bot account.
fn bot_buy<'info>(
    bot: &mut GridBot,
    market: &mut Market,
    bot_info: &AccountInfo<'info>,
    vault_info: &AccountInfo<'info>,
    fee_info: &AccountInfo<'info>,
    i: usize,
) -> Result<()> {
    let gross = bot.per_grid;
    let fee = gross.checked_mul(TAKER_FEE_BPS).unwrap_or(0) / BPS_DENOMINATOR;
    let net = gross - fee;

    **bot_info.try_borrow_mut_lamports()? -= gross;
    **vault_info.try_borrow_mut_lamports()? += net;
    **fee_info.try_borrow_mut_lamports()? += fee;

    bot.collateral[i] = net;
    bot.entry_price[i] = market.mark_price;
    bot.entry_funding[i] = market.funding_rate_cumulative;

    market.open_interest_long = market.open_interest_long.saturating_add(net);
    market.notional_long = market.notional_long.saturating_add(net);
    market.max_loss_long = market.max_loss_long.saturating_add(max_loss_at_cap(net, 1));
    market.total_fees_collected = market.total_fees_collected.saturating_add(fee);
    Ok(())
}

/// Same settlement as `close_position` for a 1x long, paid back into the bot account.
fn bot_sell<'info>(
    bot: &mut GridBot,
    market: &mut Market,
    bot_info: &AccountInfo<'info>,
    vault_info: &AccountInfo<'info>,
    i: usize,
) -> Result<()> {
    let collateral = bot.collateral[i];
    let pnl = calc_pnl(0, market.mark_price, bot.entry_price[i], collateral, 1);
    let funding = calc_funding_payment(0, market.funding_rate_cumulative, bot.entry_funding[i], collateral);
    let rent_min = Rent::get()?.minimum_balance(8);
    let pool = free_reserve(vault_info.lamports(), rent_min, market.open_interest_long, market.open_interest_short);
    let raw = settle(collateral, pnl.saturating_add(funding), pool);
    let close_fee = raw.checked_mul(TAKER_FEE_BPS).unwrap_or(0) / BPS_DENOMINATOR;
    let payout = (raw - close_fee).min(vault_info.lamports().saturating_sub(rent_min));

    **vault_info.try_borrow_mut_lamports()? -= payout;
    **bot_info.try_borrow_mut_lamports()? += payout;

    bot.realized = bot.realized.saturating_add(payout as i64 - bot.per_grid as i64);
    bot.trades = bot.trades.saturating_add(1);
    bot.collateral[i] = 0;

    market.open_interest_long = market.open_interest_long.saturating_sub(collateral);
    market.notional_long = market.notional_long.saturating_sub(collateral);
    market.max_loss_long = market.max_loss_long.saturating_sub(max_loss_at_cap(collateral, 1));
    Ok(())
}

/// A grid holds a position when its `collateral` is above zero.
#[account]
#[derive(InitSpace)]
pub struct GridBot {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub nonce: i64,
    pub lower: u64,
    pub upper: u64,
    pub count: u8,
    pub per_grid: u64,
    pub started: bool,
    pub bump: u8,
    pub trades: u32,
    /// Lamports gained or lost by completed buy-and-sell rounds.
    pub realized: i64,
    pub collateral: [u64; MAX_GRIDS],
    pub entry_price: [u64; MAX_GRIDS],
    pub entry_funding: [i64; MAX_GRIDS],
}

#[derive(Accounts)]
#[instruction(nonce: i64)]
pub struct CreateBot<'info> {
    #[account(
        init, payer = owner, space = 8 + GridBot::INIT_SPACE,
        seeds = [b"bot", owner.key().as_ref(), &nonce.to_le_bytes()], bump,
    )]
    pub bot: Box<Account<'info, GridBot>>,
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CrankBot<'info> {
    #[account(mut, has_one = market @ FuturesError::InvalidMarket)]
    pub bot: Box<Account<'info, GridBot>>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, VaultAccount>,
    /// CHECK: Market authority / fee collector
    #[account(mut, constraint = authority.key() == market.authority @ FuturesError::Unauthorized)]
    pub authority: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct CloseBot<'info> {
    #[account(
        mut, close = owner,
        has_one = owner @ FuturesError::Unauthorized,
        has_one = market @ FuturesError::InvalidMarket,
    )]
    pub bot: Box<Account<'info, GridBot>>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, VaultAccount>,
    #[account(mut)]
    pub owner: Signer<'info>,
}

// ─── Accounts ───────────────────────────────────────────────────────────────

// New fields are appended at the end so the first 107 bytes keep their layout.
#[account]
pub struct Market {
    pub commodity: [u8; 16],
    pub mark_price: u64,
    pub last_price_update: i64,
    pub open_interest_long: u64,
    pub open_interest_short: u64,
    pub total_fees_collected: u64,
    pub authority: Pubkey,
    pub bump: u8,
    pub vault_bump: u8,
    pub funding_rate_cumulative: i64,
    pub last_funding_time: i64,
    pub is_paused: bool,
    pub oracle: Pubkey,
    pub notional_long: u64,
    pub notional_short: u64,
    /// Sum over open longs of the most each one can lose at the maximum move.
    pub max_loss_long: u64,
    /// Same for shorts.
    pub max_loss_short: u64,
}

impl Market {
    pub const SIZE: usize = 8 + 16 + 8 + 8 + 8 + 8 + 8 + 32 + 1 + 1 + 8 + 8 + 1 + 32 + 8 + 8 + 8 + 8;
}

#[account]
pub struct Position {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub direction: u8,
    pub collateral: u64,
    pub entry_price: u64,
    pub opened_at: i64,
    pub fee_paid: u64,
    pub leverage: u8,
    pub is_open: bool,
    pub bump: u8,
    pub entry_funding_rate: i64,
}

impl Position {
    pub const SIZE: usize = 8 + 32 + 32 + 1 + 8 + 8 + 8 + 8 + 1 + 1 + 1 + 8;
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct PricePoint {
    pub ts: i64,
    pub price: u64,
}

/// Ring buffer of the most recent oracle prices. Read by the chart.
#[account]
pub struct PriceHistory {
    pub market: Pubkey,
    pub head: u8,
    pub len: u8,
    pub points: [PricePoint; HISTORY_LEN],
}

impl PriceHistory {
    pub const SIZE: usize = 8 + 32 + 1 + 1 + 16 * HISTORY_LEN;
}

#[account]
pub struct VaultAccount {}

// ─── Account Contexts ───────────────────────────────────────────────────────

#[derive(Accounts)]
#[instruction(commodity: String)]
pub struct InitializeMarket<'info> {
    #[account(
        init, payer = authority, space = Market::SIZE,
        seeds = [b"market", commodity.as_bytes()], bump,
    )]
    pub market: Account<'info, Market>,
    #[account(
        init, payer = authority, space = 8,
        seeds = [b"vault", market.key().as_ref()], bump,
    )]
    pub vault: Account<'info, VaultAccount>,
    #[account(
        init, payer = authority, space = PriceHistory::SIZE,
        seeds = [b"history", market.key().as_ref()], bump,
    )]
    pub history: Box<Account<'info, PriceHistory>>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdatePrice<'info> {
    #[account(mut, has_one = oracle @ FuturesError::Unauthorized)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [b"history", market.key().as_ref()], bump,
        has_one = market @ FuturesError::InvalidMarket,
    )]
    pub history: Box<Account<'info, PriceHistory>>,
    pub oracle: Signer<'info>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct PriceReport {
    pub price: u64,
}

#[event]
pub struct ReportApplied {
    pub market: Pubkey,
    pub report: PriceReport,
}

#[account]
pub struct ReportConfig {
    pub admin: Pubkey,
    pub forwarder_program: Pubkey,
}

impl ReportConfig {
    pub const SIZE: usize = 8 + 32 + 32;
}

#[derive(Accounts)]
pub struct InitReportConfig<'info> {
    #[account(init, payer = admin, space = ReportConfig::SIZE, seeds = [b"report_config"], bump)]
    pub config: Account<'info, ReportConfig>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetForwarder<'info> {
    #[account(mut, seeds = [b"report_config"], bump, has_one = admin @ FuturesError::Unauthorized)]
    pub config: Account<'info, ReportConfig>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct OnReport<'info> {
    /// CHECK: forwarder state, owned by the forwarder program. Used to derive the expected authority.
    pub forwarder_state: UncheckedAccount<'info>,
    /// Program-derived signer supplied by the forwarder when it calls this instruction.
    pub forwarder_authority: Signer<'info>,
    #[account(seeds = [b"report_config"], bump)]
    pub config: Account<'info, ReportConfig>,
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [b"history", market.key().as_ref()], bump,
        has_one = market @ FuturesError::InvalidMarket,
    )]
    pub history: Box<Account<'info, PriceHistory>>,
}

#[derive(Accounts)]
pub struct SetOracle<'info> {
    #[account(mut, has_one = authority @ FuturesError::Unauthorized)]
    pub market: Account<'info, Market>,
    pub authority: Signer<'info>,
    /// CHECK: New oracle key
    pub new_oracle: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct FundReserve<'info> {
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, VaultAccount>,
    #[account(mut)]
    pub funder: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(direction: u8, nonce: i64, collateral_lamports: u64, leverage: u8)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(
        init, payer = trader, space = Position::SIZE,
        seeds = [b"position", trader.key().as_ref(), market.key().as_ref(), &nonce.to_le_bytes()],
        bump,
    )]
    pub position: Account<'info, Position>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, VaultAccount>,
    /// CHECK: Market authority / fee collector
    #[account(mut, constraint = authority.key() == market.authority @ FuturesError::Unauthorized)]
    pub authority: AccountInfo<'info>,
    #[account(mut)]
    pub trader: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [b"position", trader.key().as_ref(), market.key().as_ref(), &position.opened_at.to_le_bytes()],
        bump = position.bump,
        has_one = market @ FuturesError::InvalidMarket,
    )]
    pub position: Account<'info, Position>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, VaultAccount>,
    #[account(mut)]
    pub trader: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [b"position", position.owner.as_ref(), market.key().as_ref(), &position.opened_at.to_le_bytes()],
        bump = position.bump,
        has_one = market @ FuturesError::InvalidMarket,
    )]
    pub position: Account<'info, Position>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, VaultAccount>,
    #[account(mut)]
    pub liquidator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ApplyFunding<'info> {
    #[account(mut)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct PauseMarket<'info> {
    #[account(mut, has_one = authority @ FuturesError::Unauthorized)]
    pub market: Account<'info, Market>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct WithdrawReserve<'info> {
    #[account(has_one = authority @ FuturesError::Unauthorized)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, VaultAccount>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TransferAuthority<'info> {
    #[account(mut, has_one = authority @ FuturesError::Unauthorized)]
    pub market: Account<'info, Market>,
    pub authority: Signer<'info>,
    /// CHECK: New authority
    pub new_authority: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct ClosePositionAccount<'info> {
    #[account(
        mut, close = owner,
        constraint = !position.is_open @ FuturesError::PositionStillOpen,
        constraint = position.owner == owner.key() @ FuturesError::Unauthorized,
    )]
    pub position: Account<'info, Position>,
    /// CHECK: Original position owner
    #[account(mut)]
    pub owner: AccountInfo<'info>,
}

// ─── Errors ─────────────────────────────────────────────────────────────────

#[error_code]
pub enum FuturesError {
    #[msg("Invalid price")]
    InvalidPrice,
    #[msg("Invalid direction")]
    InvalidDirection,
    #[msg("Name too long")]
    CommodityNameTooLong,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Already closed")]
    PositionAlreadyClosed,
    #[msg("Not liquidatable")]
    NotLiquidatable,
    #[msg("Wrong market")]
    InvalidMarket,
    #[msg("Too small")]
    CollateralTooSmall,
    #[msg("Bad leverage")]
    InvalidLeverage,
    #[msg("Paused")]
    MarketPaused,
    #[msg("Too early")]
    FundingTooEarly,
    #[msg("Nothing to withdraw")]
    NothingToWithdraw,
    #[msg("Stale price")]
    StalePrice,
    #[msg("Still open")]
    PositionStillOpen,
    #[msg("Price update moves the price too far")]
    PriceJumpTooLarge,
    #[msg("Market reserve too low for this trade")]
    ReserveTooLow,
    #[msg("Report did not come through the configured forwarder")]
    InvalidForwarder,
    #[msg("Report could not be decoded")]
    BadReport,
    #[msg("Bad grid settings")]
    BadGrid,
}

// ─── Tests ──────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    const SOL: u64 = 1_000_000_000;

    #[test]
    fn pnl_long_and_short_are_mirror_images() {
        // +10% move, 1 SOL, 1x
        assert_eq!(calc_pnl(0, 110, 100, SOL, 1), (SOL / 10) as i64);
        assert_eq!(calc_pnl(1, 90, 100, SOL, 1), (SOL / 10) as i64);
        assert_eq!(calc_pnl(0, 90, 100, SOL, 1), -((SOL / 10) as i64));
    }

    #[test]
    fn pnl_profit_is_capped_at_the_max_move() {
        // A 100% move pays the same as a 30% move.
        assert_eq!(calc_pnl(0, 200, 100, SOL, 1), calc_pnl(0, 130, 100, SOL, 1));
        assert_eq!(calc_pnl(0, 130, 100, SOL, 10), (SOL * 3) as i64);
    }

    #[test]
    fn pnl_losses_are_not_capped() {
        assert!(calc_pnl(0, 10, 100, SOL, 10) < -(SOL as i64));
    }

    #[test]
    fn grid_rules() {
        assert_eq!(grid_level(100, 200, 5, 0), 100);
        assert_eq!(grid_level(100, 200, 5, 5), 200);
        // First run: buy every grid whose sell line is above the price.
        assert_eq!(grid_action(false, false, 150, 160, 180), GridAction::Buy);
        assert_eq!(grid_action(false, false, 150, 100, 120), GridAction::Hold);
        // Later: buy only at or below the buy line, sell at or above the sell line.
        assert_eq!(grid_action(false, true, 150, 140, 160), GridAction::Hold);
        assert_eq!(grid_action(false, true, 140, 140, 160), GridAction::Buy);
        assert_eq!(grid_action(true, true, 159, 140, 160), GridAction::Hold);
        assert_eq!(grid_action(true, true, 160, 140, 160), GridAction::Sell);
    }

    #[test]
    fn deviation_guard() {
        assert!(within_deviation(100, 125));
        assert!(within_deviation(100, 75));
        assert!(!within_deviation(100, 126));
        assert!(!within_deviation(100, 74));
    }

    #[test]
    fn settle_pays_gains_only_from_the_pool() {
        assert_eq!(settle(100, 40, 1_000), 140);
        assert_eq!(settle(100, 40, 25), 125);
        assert_eq!(settle(100, 40, 0), 100);
    }

    #[test]
    fn settle_takes_losses_from_collateral() {
        assert_eq!(settle(100, -30, 1_000), 70);
        assert_eq!(settle(100, -500, 1_000), 0);
    }

    #[test]
    fn max_loss_levels_off_for_high_leverage() {
        assert_eq!(max_loss_at_cap(SOL, 1), SOL * 3 / 10);
        assert_eq!(max_loss_at_cap(SOL, 3), SOL * 9 / 10);
        // 10x would be 300% of collateral. It is limited to what stays in the pot.
        assert_eq!(max_loss_at_cap(SOL, 10), SOL * 98 / 100);
    }

    #[test]
    fn free_reserve_excludes_collateral_and_rent() {
        assert_eq!(free_reserve(10, 2, 3, 4), 1);
        assert_eq!(free_reserve(1, 2, 3, 4), 0);
    }

    #[test]
    fn history_ring_wraps_and_counts() {
        let mut h = PriceHistory {
            market: Pubkey::default(),
            head: 0,
            len: 0,
            points: [PricePoint { ts: 0, price: 0 }; HISTORY_LEN],
        };
        for i in 0..(HISTORY_LEN as u64 + 5) {
            push_history(&mut h, i as i64, 1000 + i);
        }
        assert_eq!(h.len as usize, HISTORY_LEN);
        assert_eq!(h.head as usize, 5);
        // Newest point sits just behind head, oldest sits at head.
        assert_eq!(h.points[4].price, 1000 + HISTORY_LEN as u64 + 4);
        assert_eq!(h.points[5].price, 1000 + 5);
    }
}
