import { BrowserRouter, Route, Routes } from "react-router-dom";
import Landing from "@/pages/Landing";
import Bot from "./pages/Bot";
import MineralFutures from "@/pages/MineralFutures";

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Routes>
        <Route path="/trade" element={<MineralFutures />} />
        <Route path="/bot" element={<Bot />} />
        <Route path="*" element={<Landing />} />
      </Routes>
    </BrowserRouter>
  );
}
