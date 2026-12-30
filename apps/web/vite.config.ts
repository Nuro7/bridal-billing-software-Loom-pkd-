import { defineConfig,loadEnv } from "vite";
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({mode})=>{
 const config=loadEnv(mode,path.resolve(import.meta.dirname,"../.."),"");
 return {
  plugins: [react(), tailwindcss()],
  server: {
    host:"127.0.0.1",port:Number(process.env.WEB_PORT??config.WEB_PORT??5173),strictPort:true,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.API_PORT??config.API_PORT??4000}`,
        changeOrigin: true,
      },
      "/health": {
        target: `http://127.0.0.1:${process.env.API_PORT??config.API_PORT??4000}`,
        changeOrigin: true,
      },
    },
  },
 };});
