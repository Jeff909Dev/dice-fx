// The product's visible name, from shared/product.json: the one place it lives. Node reads it through
// shared/product.mjs, CMake in plugin/CMakeLists.txt, and vite.config.ts puts it in index.html's title.
import product from "@shared/product.json";

export const PRODUCT_NAME: string = product.name;
