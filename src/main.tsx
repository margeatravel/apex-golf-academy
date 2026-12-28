import "./lib/demoFetchGuard";
import "./lib/demoClientGuard";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { startDayBackground } from "./lib/dayBackground";

startDayBackground();

createRoot(document.getElementById("root")!).render(<App />);
