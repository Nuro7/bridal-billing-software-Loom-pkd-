import { defineConfig } from "vitest/config";
import { config } from "dotenv";
import path from "node:path";
config({path:path.resolve(import.meta.dirname,"../../.env")});
export default defineConfig({test:{testTimeout:30000,hookTimeout:60000,fileParallelism:false}});
