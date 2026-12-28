// Compatibility export for Worker callers; the rules live in the browser-safe shared module.
import engine from "../client/engine.js";
export const {makeState,makeMove,status,legal,validSetup,mode,upgradeState}=engine;
