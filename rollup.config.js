import resolve  from "@rollup/plugin-node-resolve";  // ← node-resolve pas plugin-resolve
import commonjs from "@rollup/plugin-commonjs";

export default {
  input: "src/main.js",
  output: {
    file:   "frontend/build/main.js",
    format: "esm",
  },
  plugins: [
    resolve(),
    commonjs(),
  ],
};