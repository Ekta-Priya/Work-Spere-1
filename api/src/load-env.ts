import { config } from "dotenv";
import { resolve } from "node:path";

const apiDirectory = process.cwd();

config({ path: resolve(apiDirectory, ".env") });
config({ path: resolve(apiDirectory, "..", ".env.local") });
