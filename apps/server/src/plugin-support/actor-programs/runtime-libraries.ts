/** The actor workspace links these libraries at runtime; they are not imported but resolved by their name. */
export const uiRuntimeLibraries = ["react", "react-dom", "@types/react", "@types/react-dom", "@base-ui/react", "class-variance-authority", "cn", "lucide-react"] as const;

const backendLibraries = ["@types/node", "typescript", "tsx", "typebox", "esbuild"] as const;

export const runtimeLibraries = (headless: boolean) => headless ? backendLibraries : [...uiRuntimeLibraries, ...backendLibraries];
