import { asyncifyBridge } from "../src/bridges/asyncify.js";
import { jspiBridge } from "../src/bridges/jspi.js";

/** Every bridge that has to behave the same in a replay. */
export const BRIDGES = [
  { name: "JSPI", bridge: jspiBridge },
  { name: "Asyncify", bridge: asyncifyBridge },
];
