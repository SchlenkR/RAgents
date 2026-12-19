import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

const uiControls = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      forbidden: "Use visible text, aria-label, or aria-description instead of a native title tooltip.",
      cancel: 'Use variant="ghost" for Cancel.',
      edge: "Put the divider between entries, clear of rounded bottom corners.",
      frame: "Use Card or a shared popup frame.",
      width: 'Use size="wide", or set a max-w- class so the dialog has a limit on wide screens.',
    },
  },
  create(context) {
    const controls = new Set();
    const buttons = new Set(["Button"]);
    const namespaces = new Set();
    const library = /\/packages\/ui\/src\/(ui|actor-programs\/client-ui)\//.test(context.filename.replaceAll("\\", "/"));
    const checkClasses = (node, text) => {
      if (typeof text !== "string" || !text.includes("rounded")) return;
      const classes = text.split(/\s+/);
      if (classes.some((token) => /(?:^|:)border-b(?:-[1-9]\d*|-\[[1-9].*\])?$/.test(token))
        && classes.some((token) => /(?:^|:)rounded(?:-(?!(?:none|t|tl|tr)(?:-|$)).+)?$/.test(token))) {
        context.report({ node, messageId: "edge" });
      }
      if (library || !classes.some((token) => /^rounded(?:-(?!none$|full$).+)?$/.test(token))) return;
      const surface = classes.some((token) => /^bg-(card|popover)(?:\/|$)/.test(token));
      const plain = !classes.some((token) => /^(bg-|border-(transparent|dashed|dotted|border-strong))/.test(token));
      if (((plain || surface) && classes.some((token) => /^border(?:-[1-9]\d*)?$/.test(token)))
        || (surface && classes.some((token) => /^ring(?:-[1-9]\d*)?$/.test(token)))) {
        context.report({ node, messageId: "frame" });
      }
    };
    const tagIsControl = (tag) => tag.type === "JSXIdentifier"
      ? /^[a-z]/.test(tag.name) || controls.has(tag.name)
      : tag.type === "JSXMemberExpression" && (tagIsControl(tag.object) || namespaces.has(tag.object.name));
    const isUiModule = (source) => source === "@base-ui/react" || source.startsWith("@base-ui/react/") || source === "lucide-react" || source === "@ragents/web/ui"
      || /(?:^|\/)ui(?:\/[^/]+)?(?:\.[jt]sx?)?$/.test(source) || /(?:^|\/)Toolbar(?:\.tsx)?$/.test(source);
    const reportTitle = (node) => {
      if (node.type === "Property" && (node.key.name ?? node.key.value) === "title") context.report({ node, messageId: "forbidden" });
      else if (node.type === "ObjectExpression") node.properties.forEach(reportTitle);
      else if (node.type === "ConditionalExpression") { reportTitle(node.consequent); reportTitle(node.alternate); }
      else if (node.type === "LogicalExpression") { reportTitle(node.left); reportTitle(node.right); }
    };
    return {
      ImportDeclaration(node) {
        if (!isUiModule(node.source.value)) return;
        for (const specifier of node.specifiers) {
          if (specifier.imported?.name === "Button") buttons.add(specifier.local.name);
          if (specifier.type === "ImportNamespaceSpecifier") namespaces.add(specifier.local.name);
          else if (specifier.type !== "ImportSpecifier" || !["BrandLogo", "SectionHeading"].includes(specifier.imported.name)) controls.add(specifier.local.name);
        }
      },
      Literal(node) { checkClasses(node, node.value); },
      TemplateElement(node) { checkClasses(node, node.value.raw); },
      JSXElement(node) {
        const { name, attributes } = node.openingElement;
        if (!buttons.has(name.name) && !(name.property?.name === "Button" && namespaces.has(name.object.name))) return;
        if (!node.children.some((child) => child.type === "JSXText" ? child.value.trim() === "Cancel" : child.expression?.value === "Cancel")) return;
        const variant = attributes.find((attribute) => attribute.name?.name === "variant")?.value;
        if ((variant?.value ?? variant?.expression?.value) !== "ghost") context.report({ node, messageId: "cancel" });
      },
      JSXAttribute(node) {
        if (node.name.name === "title" && tagIsControl(node.parent.name)) context.report({ node, messageId: "forbidden" });
        if (node.name.name === "size" && node.value?.value === "full" && ["DialogContent", "Modal"].includes(node.parent.name.name)
          && !node.parent.attributes.some((attribute) => attribute.name?.name === "className" && /\bmax-w-/.test(context.sourceCode.getText(attribute)))) {
          context.report({ node, messageId: "width" });
        }
      },
      JSXSpreadAttribute(node) {
        if (tagIsControl(node.parent.name)) reportTitle(node.argument);
      },
    };
  },
};

export default tseslint.config(
  tseslint.configs.recommended,
  {
    files: ["apps/web/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}", "plugins/*/web/**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}", "plugins/*/{web,client}/**/*.{ts,tsx}"],
    plugins: { "ragents-ui": { rules: { controls: uiControls } } },
    rules: { "ragents-ui/controls": "error" },
  },
);
