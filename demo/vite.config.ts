import { defineConfig } from "vite";

import { ISOLATION_HEADERS } from "./isolation-headers.js";

export default defineConfig({ server: { headers: ISOLATION_HEADERS } });
