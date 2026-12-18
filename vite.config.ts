import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const CSP_HEADER = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self' blob:; connect-src 'self' https://bsc-testnet-rpc.publicnode.com https://bsc-testnet.bnbchain.org https://relayer.testnet.zama.org https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com https://ethereum-sepolia-rpc.publicnode.com; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP_HEADER,
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    port: 3006,
    strictPort: true,
    headers: SECURITY_HEADERS,
  },
  preview: {
    port: 3006,
    strictPort: true,
    headers: SECURITY_HEADERS,
  },
  worker: {
    format: "es",
  },
  build: {
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("@zama-fhe/sdk")) {
            return "zama-sdk";
          }
          if (id.includes("viem")) {
            return "viem-vendor";
          }
          if (id.includes("react-dom") || id.includes("node_modules/react/")) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
});
