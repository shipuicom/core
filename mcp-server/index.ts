#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Bundled: the binary is <pkg>/bin/mcp/index.js and the data <pkg>/assets/mcp/.
// Local dev (`bun mcp-server/index.ts`): scan.ts also writes a copy next to this file.
const DATA_CANDIDATES = [
  path.join(__dirname, '../../assets/mcp/components.json'),
  path.join(__dirname, 'components.json'),
  path.join(__dirname, '../projects/ship-ui/assets/mcp/components.json'),
];
const DATA_FILE = DATA_CANDIDATES.find((f) => fs.existsSync(f)) ?? DATA_CANDIDATES[0]!;

interface ComponentData {
  name: string;
  selector: string;
  selectorAliases?: string[];
  package?: string;
  kind?: 'component' | 'directive' | 'service';
  path: string;
  description?: string;
  keywords?: string[];
  inputs: {
    name: string;
    type: string;
    description?: string;
    defaultValue?: string;
    options?: string[];
    twoWay?: boolean;
    required?: boolean;
    transform?: string;
    acceptsAttribute?: boolean;
    configKey?: string;
  }[];
  outputs: { name: string; type: string; description?: string; twoWayOf?: string }[];
  methods: { name: string; parameters: string; returnType: string; description?: string }[];
  cssVariables: { name: string; defaultValue?: string; description?: string }[];
  /** References into examples.json. */
  examples: { name: string; id: string }[];
}
interface ExampleSource {
  name: string;
  path: string;
  html: string;
  ts: string;
}

let cache: ComponentData[] | undefined;
function loadData(): ComponentData[] {
  if (cache) return cache;
  if (!fs.existsSync(DATA_FILE)) {
    console.error(`ShipUI MCP: component data not found (looked in ${DATA_CANDIDATES.join(', ')})`);
    return [];
  }
  return (cache = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8')));
}

// Example sources are stored once (a page example is shared by many blocks) next to components.json.
let examplesCache: Record<string, ExampleSource> | undefined;
function loadExamples(): Record<string, ExampleSource> {
  if (examplesCache) return examplesCache;
  const file = path.join(path.dirname(DATA_FILE), 'examples.json');
  return (examplesCache = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : {});
}

/** A component with its example references resolved to source. */
function withExamples(c: ComponentData) {
  const sources = loadExamples();
  return {
    ...c,
    examples: c.examples.map((e) => {
      const src = sources[e.id];
      return { name: e.name, id: e.id, path: src?.path, html: src?.html ?? '', ts: src?.ts ?? '' };
    }),
  };
}

function cssVar(v: { name: string; defaultValue?: string }) {
  return `- \`${v.name}\`${v.defaultValue ? `: \`${v.defaultValue}\`` : ''}`;
}

/** Every global token as generated from styles/core/core/variables.scss, grouped by family. */
function globalTokenList(components: ComponentData[]): string {
  const vars = components.find((c) => c.selector === 'global-variables')?.cssVariables ?? [];
  const groups: [string, RegExp][] = [
    ['Palette scales (1–12, gradients g2/g3, contrast c8)', /^--(primary|accent|warn|error|success|base)-/],
    ['Typography', /^--(display|title|paragraph|code)-|^--font-/],
    ['Shape', /^--shape-/],
    ['Spacing: fixed steps', /^--space-/],
    ['Spacing: density-driven padding / gap tiers', /^--(pad|gap)-/],
    ['Shadows & borders', /^--(box-shadow|border)-/],
    ['Website blocks', /^--block-/],
  ];
  const used = new Set<string>();
  const sections = groups.map(([title, re]) => {
    const list = vars.filter((v) => re.test(v.name) && !used.has(v.name));
    list.forEach((v) => used.add(v.name));
    return list.length ? `### ${title}\n${list.map(cssVar).join('\n')}` : '';
  });
  const rest = vars.filter((v) => !used.has(v.name));
  if (rest.length) sections.push(`### Other\n${rest.map(cssVar).join('\n')}`);
  return sections.filter(Boolean).join('\n\n');
}

/** Component variable prefixes (`--btn-*` → [shButton]) derived from the scanned stylesheets. */
function componentPrefixList(components: ComponentData[]): string {
  const shared = new Set(['sheet', 'ff', 'c', 'loader', 'chip', 'pad', 'gap', 'base', 'primary']);
  const byPrefix = new Map<string, Set<string>>();
  for (const c of components) {
    if (c.selector === 'global-variables' || c.selector === 'sheet-variables') continue;
    const counts = new Map<string, number>();
    for (const v of c.cssVariables) {
      const p = v.name.slice(2).split('-')[0]!;
      if (!shared.has(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!top) continue;
    if (!byPrefix.has(top)) byPrefix.set(top, new Set());
    byPrefix.get(top)!.add(c.selector);
  }
  return [...byPrefix]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, sels]) => `- \`--${p}-*\`: ${[...sels].map((s) => `\`${s}\``).join(', ')}`)
    .join('\n');
}

const server = new Server(
  {
    name: 'ship-ui-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
      prompts: {},
    },
  }
);

/**
 * Resources: Each component is a resource.
 */
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  const components = loadData();
  return {
    resources: components.map((c) => ({
      uri: `ship-ui://components/${c.selector}`,
      name: c.name,
      description: `ShipUI Component: ${c.selector}`,
      mimeType: 'application/json',
    })),
  };
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const components = loadData();
  const uri = new URL(request.params.uri);
  const selector = uri.pathname.split('/').pop();
  const component = components.find((c) => c.selector === selector);

  if (!component) {
    throw new Error(`Component ${selector} not found`);
  }

  return {
    contents: [
      {
        uri: request.params.uri,
        mimeType: 'application/json',
        text: JSON.stringify(withExamples(component), null, 2),
      },
    ],
  };
});

/**
 * Tools: SEARCH, GET_USAGE, SETUP, DESIGN_TOKENS, ABBREVIATIONS, ICONS
 */
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'search_components',
        description: 'Search for ShipUI components by name or selector',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query' },
          },
          required: ['query'],
        },
      },
      {
        name: 'get_component_details',
        description: 'Get full details of a component including examples and css variables',
        inputSchema: {
          type: 'object',
          properties: {
            selector: { type: 'string', description: 'Component selector (e.g. sh-button)' },
          },
          required: ['selector'],
        },
      },
      {
        name: 'get_setup_instructions',
        description: 'Get step-by-step setup and installation instructions for ShipUI in an Angular 19+ project',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'get_design_tokens',
        description: 'Get a comprehensive guide on ShipUI design tokens including Radix 1-12 colors, typography, shapes, and utility classes',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'get_css_variable_abbreviations',
        description: 'Get the complete cheat sheet for minified CSS variables and abbreviations used in ShipUI components (e.g. --btn-px, --sheet-bg-h)',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'get_icon_guide',
        description: 'Get the setup and usage instructions for custom icon subsetting with Phosphor Icons and ship-fg CLI',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const components = loadData();
  const { name, arguments: args } = request.params;

  if (name === 'search_components') {
    const { query } = args as { query: string };
    const results = components.filter((c) => {
      const q = query.toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        c.selector.toLowerCase().includes(q) ||
        c.keywords?.some((k) => k.toLowerCase().includes(q))
      );
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            results.map((c) => ({
              name: c.name,
              selector: c.selector,
              kind: c.kind,
              package: c.package,
              description: c.description?.split('\n')[0],
              keywords: c.keywords,
            })),
            null,
            2
          ),
        },
      ],
    };
  }

  if (name === 'get_component_details') {
    const { selector } = args as { selector: string };
    const component = components.find((c) => c.selector === selector);
    if (!component) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Component ${selector} not found` }],
      };
    }
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(withExamples(component), null, 2),
        },
      ],
    };
  }

  if (name === 'get_setup_instructions') {
    return {
      content: [
        {
          type: 'text',
          text: `# ShipUI Setup & Installation Guide

To integrate ShipUI in your Angular project, you must be using Angular 19 or newer. Follow these steps:

## 1. Install Package
\`\`\`bash
npm i -S @ship-ui/core
\`\`\`

## 2. Import Global Styles
Add this import at the top of your \`src/styles.scss\` (or main styles file):
\`\`\`scss
@use '@ship-ui/core/styles';
\`\`\`

## 3. Configure Assets in angular.json
To enable bundling of default ShipUI fonts and assets, add the assets glob pattern to your project's assets array under \`architect.build.options.assets\` and \`architect.serve.options.assets\`:
\`\`\`json
"assets": [
  "src/assets",
  {
    "glob": "**/*",
    "input": "./node_modules/@ship-ui/core/assets",
    "output": "./ship-ui-assets/"
  }
]
\`\`\`

## 4. Setup Icon Font CLI
Add scripts to \`package.json\` for compilation and watching of the custom Phosphor icon font:
\`\`\`json
"scripts": {
  "gen:font": "ship-fg --src='./src' --out='./src/assets' --rootPath='./'",
  "watch:font": "ship-fg --src='./src' --out='./src/assets' --rootPath='./' --watch",
  "start": "npm run watch:font & ng serve",
  "build": "npm run gen:font & ng build"
}
\`\`\`

Add the generated sheet link inside your \`<head>\` tag in \`index.html\`:
\`\`\`html
<link rel="stylesheet" href="/ship.css" />
\`\`\``,
        },
      ],
    };
  }

  if (name === 'get_design_tokens') {
    return {
      content: [
        {
          type: 'text',
          text: `# ShipUI Design Tokens Guide

ShipUI implements a cohesive, highly customizable design system based on modern CSS properties.

## 1. HSL Color Scale (Radix 1-12 aligned)
ShipUI uses semantic scales from 1 (lightest background / darkest shadow) to 12 (darkest text / solid foreground).
Available palettes: \`--primary-\`, \`--accent-\`, \`--warn-\`, \`--error-\`, \`--success-\`, \`--base-\`.

Example Color CSS Variables:
- \`--primary-1\`: Base app background
- \`--primary-2\`: Subtle background
- \`--primary-3\`: UI element background
- \`--primary-4\`: Hover state background
- \`--primary-5\`: Active state background
- \`--primary-8\`: Brand primary color / solid border
- \`--primary-9\`: Brand hover primary color
- \`--primary-12\`: High contrast text

We also provide gradient scales for backgrounds:
- \`--primary-g2\` / \`--primary-g3\`
- \`--accent-g2\` / \`--accent-g3\`
- \`--warn-g2\` / \`--warn-g3\`
- \`--error-g2\` / \`--error-g3\`
- \`--success-g2\` / \`--success-g3\`
- \`--base-g2\` / \`--base-g3\` / \`--base-g6\` / \`--base-g7\`

Each palette also has a contrast text colour, \`--<palette>-c8\` (text on a \`-8\` fill), and \`--light-text\` / \`--dark-text\` are the fixed contrast colours.

Inside a component, the \`color\` input (\`primary\`, \`accent\`, …) maps the chosen palette onto the current-colour scale \`--c-1\` … \`--c-12\`, \`--c-g2\` / \`--c-g3\` and \`--c-c8\`. Read those in custom styles that should follow the component's colour, with a base fallback: \`var(--c-8, var(--base-12))\`.

## 2. Typography Scale
Custom typography definitions utilizing \`Inter Tight\`:
- \`--display-10\` to \`--display-50\` (Large hero titles)
- \`--title-10\` to \`--title-30B\` (Section headers)
- \`--paragraph-10\` to \`--paragraph-40B\` (Body, labels, and micro-copy)
- \`--code-10\` to \`--code-30\` (Monospace text)

Usage Example:
\`\`\`css
.card-title {
  font: var(--title-30B);
}
\`\`\`

## 3. Shape Scale
Used for rounded borders, scaling using \`--shape-scale\` multiplier (default is \`1\`):
- \`--shape-1\`: 4px border-radius
- \`--shape-2\`: 8px border-radius
- \`--shape-3\`: 12px border-radius
- \`--shape-4\`: 16px border-radius
- \`--shape-5\`: 20px border-radius

## 4. Shadows & Borders
- Shadows: \`--box-shadow-10\` to \`--box-shadow-60\`.
- Borders: \`--border-10\` (thin base color border), \`--border-20\` (medium base color border).

## 5. Global CSS Helper Classes
- \`.spacer\`: Flex-grow spacer helper (\`flex: 1 0;\`).
- \`.sh-primary\`, \`.sh-accent\`, \`.sh-warn\`, \`.sh-error\`, \`.sh-success\`: Semantic text color helpers.

## 6. Spacing
- \`--space-1\` … \`--space-8\`: fixed steps (4px … 64px).
- \`--pad-y-1\` … \`--pad-y-8\` / \`--pad-x-1\` … \`--pad-x-8\`: padding tiers that follow the density knobs \`--pad-y\` / \`--pad-x\` (ShipConfig \`paddingY\` / \`paddingX\`).
- \`--gap-y-1\` … \`--gap-y-8\` / \`--gap-x-1\` … \`--gap-x-8\`: gap tiers on the same knobs (row gaps / column gaps).

## 7. Full token list
Generated from \`styles/core/core/variables.scss\`; values are the compiled defaults (palette values shown for the default theme colours).

${globalTokenList(components)}`,
        },
      ],
    };
  }

  if (name === 'get_css_variable_abbreviations') {
    return {
      content: [
        {
          type: 'text',
          text: `# CSS Variables Abbreviations Guide

ShipUI minifies all component CSS variables to reduce production bundle size without framework specific parsers.
Variables follow the structural pattern: \`--[component]-[style]-[state]\`.
For example, \`--btn-o-a\` represents \`[button]-[opacity]-[active]\` and \`--sheet-bg-h\` \`[sheet]-[background]-[hover]\`.

Colours are not per component: buttons, chips, cards and other surfaces read the shared sheet skin (\`--sheet-c\`, \`--sheet-bg\`, \`--sheet-bc\`, \`--sheet-s\`, \`--sheet-ic\`; see the \`sheet-variables\` entry), and form controls read the form-field tokens (\`--ff-*\`). Component prefixes cover sizing, spacing and the parts specific to that component.

## Component Prefix Identifiers
Generated from each component's stylesheet (use get_component_details for its full variable list):
${componentPrefixList(components)}

## Style Property Infixes
- \`bs\` : box-shadow
- \`bg\` : background-color
- \`c\`  : color (text)
- \`br\` : border-radius
- \`bw\` : border-width
- \`b\`  : border
- \`s\`  : shape
- \`si\` : size
- \`ih\` : icon-height
- \`iw\` : icon-width
- \`ic\` : icon-color
- \`ir\` : icon-rotate
- \`h\`  : height
- \`mh\` : max-height
- \`mih\`: min-height
- \`w\`  : width
- \`mw\` : max-width
- \`miw\`: min-width
- \`f\`  : font
- \`d\`  : display
- \`o\`  : opacity
- \`ad\` : animation-duration

## State Suffixes
- \`h\` : hover
- \`a\` : active
- \`d\` : disabled
- \`s\` : selected

## Example Usage
To restyle one button's surface and size, override the sheet and button tokens on it:
\`\`\`css
.my-custom-button {
  --sheet-c: var(--accent-12);
  --sheet-bg: var(--accent-3);
  --sheet-bg-h: var(--accent-4);
  --btn-px: var(--pad-x-5);
}
\`\`\``,
        },
      ],
    };
  }

  if (name === 'get_icon_guide') {
    return {
      content: [
        {
          type: 'text',
          text: `# ShipUI Icons Integration & Usage Guide

ShipUI uses Phosphor Icons bundled into a minified custom webfont. Unused icons are automatically stripped via a custom CLI builder (\`ship-fg\`).

## 1. Icon Syntax
To render icons, use a standard element with the \`class\` prefixed with \`ph-\`.
Example:
\`\`\`html
<i class="ph ph-heart"></i>
\`\`\`

## 2. Dynamic Weight & Style Suffixes
You can use multiple Phosphor icon weights (bold, fill, light, regular, thin) in the exact same font file by suffixing the icon class name:
- Bold style: \`ph-heart-bold\`
- Fill style: \`ph-heart-fill\`
- Light style: \`ph-heart-light\`
- Thin style: \`ph-heart-thin\`
- Regular style: \`ph-heart\` (or \`ph-heart-regular\`)

Example:
\`\`\`html
<i class="ph ph-envelope-fill"></i>
\`\`\`

## 3. CLI Subsetter (ship-fg)
The subsetting engine scans your source files (\`.html\`, \`.ts\`, etc.) for references to \`ph-\` classes, downloads the respective SVG icons, and compiles them into a custom optimized web font on-the-fly.

Configuration options for \`ship-fg\`:
- \`--src\`: Directory to scan for icon classes (e.g. \`./src\`).
- \`--out\`: Directory to write generated font files (e.g. \`./src/assets\`).
- \`--rootPath\`: Output URL root path (e.g. \`./\` or \`/\`).
- \`--watch\`: Watch source files for changes and regenerate automatically.`,
        },
      ],
    };
  }

  throw new Error(`Tool ${name} not found`);
});

/**
 * Prompts: Code generation helper, setup, themes, and layouts
 */
server.setRequestHandler(ListPromptsRequestSchema, async () => {
  return {
    prompts: [
      {
        name: 'use_component',
        description: 'Generate code for using a specific ShipUI component',
        arguments: [
          {
            name: 'selector',
            description: 'The selector of the component to use',
            required: true,
          },
          {
            name: 'context',
            description: 'What are you trying to build?',
            required: false,
          },
        ],
      },
      {
        name: 'setup_project',
        description: 'Get interactive setup instructions tailored to your workspace layout',
        arguments: [
          {
            name: 'projectType',
            description: 'e.g., Standard Angular App, Nx Workspace (optional)',
            required: false,
          },
          {
            name: 'stylesFormat',
            description: 'e.g., scss, css, sass (optional)',
            required: false,
          },
        ],
      },
      {
        name: 'customize_theme',
        description: 'Generate custom CSS overrides or themes for ShipUI (colors, typography, radii)',
        arguments: [
          {
            name: 'brandColor',
            description: 'The hex or HSL value of your brand color (optional)',
            required: false,
          },
          {
            name: 'themeMode',
            description: 'light, dark, or both (optional)',
            required: false,
          },
        ],
      },
      {
        name: 'implement_layout',
        description:
          'Get the rules and component recipe for page layouts (dashboards, settings, detail pages) using @ship-ui/core/ship-layout',
        arguments: [
          {
            name: 'layoutType',
            description: 'e.g., sidebar layout dashboard, header/footer dashboard, grid gallery (optional)',
            required: false,
          },
        ],
      },
      {
        name: 'implement_website',
        description:
          'Get the rules and block recipe for website pages (landing, pricing, about, blog) using @ship-ui/core/ship-block',
        arguments: [
          {
            name: 'pageType',
            description: 'e.g., SaaS landing page, pricing page, company page (optional)',
            required: false,
          },
        ],
      },
    ],
  };
});

server.setRequestHandler(GetPromptRequestSchema, async (request) => {
  const components = loadData();
  const { name, arguments: args } = request.params;

  if (name === 'use_component') {
    const selector = args?.selector;
    const context = args?.context || 'a new feature';
    const component = components.find((c) => c.selector === selector);

    if (!component) {
      throw new Error(`Component ${selector} not found`);
    }

    const example = withExamples(component).examples[0] || { html: '<!-- No example available -->', ts: '// No example available' };

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to use the ${component.name} ${component.kind ?? 'component'} (${component.selector}) in ${context}.
Here are the component details:

Import:
\`import { ${component.name} } from '${component.package ?? '@ship-ui/core'}';\`

Description:
${component.description || 'No description available'}

Keywords:
${component.keywords?.join(', ') || 'None'}

Inputs:
${component.inputs
  .map(
    (i) =>
      `- ${i.name} (${i.type})${i.defaultValue ? ` (default: ${i.defaultValue})` : ''}${
        i.options ? ` [options: ${i.options.join(', ')}]` : ''
      }${i.description ? `: ${i.description}` : ''}`
  )
  .join('\n')}

Outputs:
${component.outputs.map((o) => `- ${o.name} (${o.type})${o.description ? `: ${o.description}` : ''}`).join('\n')}

CSS Variables:
${component.cssVariables.map((v) => `- ${v.name}${v.defaultValue ? ` (default: ${v.defaultValue})` : ''}`).join('\n')}

Methods:
${
  component.methods
    ?.map((m) => `- ${m.name}(${m.parameters}): ${m.returnType}${m.description ? `: ${m.description}` : ''}`)
    .join('\n') || 'None'
}

Example HTML:
\`\`\`html
${example.html}
\`\`\`

Example TS:
\`\`\`typescript
${example.ts}
\`\`\`

Please help me implement this in my project.`,
          },
        },
      ],
    };
  }

  if (name === 'setup_project') {
    const projectType = args?.projectType || 'Standard Angular App';
    const stylesFormat = args?.stylesFormat || 'scss';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to integrate ShipUI in my ${projectType} project. I'm using ${stylesFormat} for styles. Please guide me through a full customized setup. Include installation commands, asset configuration in angular.json, global imports, CLI watchers for custom phosphor icons, and how to verify everything is working.`,
          },
        },
      ],
    };
  }

  if (name === 'customize_theme') {
    const brandColor = args?.brandColor || 'hsl(217, 91%, 60%)';
    const themeMode = args?.themeMode || 'both';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to customize the ShipUI design system theme. My target brand color is: ${brandColor}. I want to support ${themeMode} color mode(s). Please help me generate custom Radix-like 1-12 HSL scale overrides, custom theme utility rules, light-dark() CSS properties, and custom border/shape or shadow overrides. Ensure all generated classes correctly override ShipUI base styles.`,
          },
        },
      ],
    };
  }

  if (name === 'implement_layout') {
    const layoutType = args?.layoutType || 'sidebar layout dashboard';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to build a ${layoutType} with ShipUI. Use the layout components from '@ship-ui/core/ship-layout' for the page structure (call get_component_details for each one you use), and plain CSS for everything inside them.

Rules:
- Layout components are slot based: put the parts in and they arrange them. \`<sh-lo-page>\` takes \`nav\` (breadcrumbs), \`h1\`, \`p\`, buttons marked \`actions\`, \`sh-tabs\`, the content, and an element marked \`aside\`. \`<sh-lo-section>\` takes \`h2\`, \`p\`, \`actions\`, then content. \`<sh-lo-setting>\` takes \`label\`, \`p\`, then the control. \`<sh-lo-empty-state>\` takes \`sh-icon\`, \`h3\`, \`p\`, buttons. \`<sh-lo-toolbar>\` is a Gmail-style action bar: icon-only \`button shButton\`s (one \`sh-icon\` each, \`shTooltip\` for the label) grouped with \`sh-divider\`s, an optional \`sh-checkbox label="Select all"\`/\`sh-menu\` (give its icon-only trigger a \`shTooltip\`) at the start, and count/pagination marked \`end\`; the toolbar makes the buttons flat and square, so don't set variant/noBg on them. \`<sh-lo-stat>\` takes \`sh-icon\`, \`p\` (label), \`h3\` (value), \`sh-chip\` (delta), \`sh-chart-sparkline\`; put stats in a CSS grid. \`<sh-lo-details>\` takes \`h3\`, \`actions\` and \`sh-lo-detail\` rows (\`dt\` + value). \`<sh-lo-timeline>\` takes \`sh-lo-timeline-item\`s (\`sh-avatar\`/\`sh-icon\`, \`b\`, \`time\`, \`p\`).
- The layout owns the outer rhythm (page padding, gaps between sections, header spacing): never add margins to slotted parts, and never wrap them in extra divs.
- Inside your own content write normal CSS (flex/grid) and use the gap tiers for gaps, \`var(--gap-y-1)\` … \`var(--gap-y-8)\` between stacked items and \`var(--gap-x-1)\` … \`var(--gap-x-8)\` between items side by side (4px … 64px at the default density, they follow \`--pad-y\` / \`--pad-x\`), and the padding tiers \`var(--pad-y-N)\` / \`var(--pad-x-N)\` for padding — no other pixel values. Override a layout's rhythm through its variables (\`--page-gap\`, \`--section-gap\`, …) rather than restyling it.
- Every layout takes \`variant="type-b" | "type-c"\` (see get_component_details); a project default is set in ShipConfig, e.g. \`{ layoutSection: { variant: 'type-b' } }\`, so omit \`variant\` unless the page needs a specific one.
- \`<sh-lo-page size="small">\` for forms and settings, default for most pages, \`large\` for dense dashboards. Settings pages are \`sh-lo-page size="small"\` → \`sh-lo-section\`s → \`sh-card\` containing \`sh-lo-setting\`s.
- App chrome (sidebar navigation) is \`<sh-sidenav>\`; the \`<sh-lo-page>\` goes in its main content.`,

          },
        },
      ],
    };
  }

  if (name === 'implement_website') {
    const pageType = args?.pageType || 'SaaS landing page';

    return {
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `I want to build a ${pageType} with ShipUI. Compose it from the website blocks in '@ship-ui/core/ship-block' (call get_component_details for each one you use), stacked one after another, and plain CSS only for content inside them.

Rules:
- Blocks are slot based. Section blocks share one header: an element marked \`eyebrow\` (or an \`sh-chip\`), an \`h2\`, a \`p\` and buttons marked \`actions\`, then their items: \`<sh-bl-features>\` → \`sh-bl-feature\` (\`sh-icon\`, \`h3\`, \`p\`), \`<sh-bl-steps>\` → \`sh-bl-step\`, \`<sh-bl-stats>\` → \`sh-bl-stat\` (\`b\` value, \`p\` label), \`<sh-bl-testimonials>\` → \`sh-bl-testimonial\` (\`blockquote\`, \`sh-avatar\`, \`b\` name, \`span\` role), \`<sh-bl-pricing>\` → \`sh-bl-pricing-tier\` (\`h3\`, \`p\`, \`[price]\`, \`ul\`, a button; \`featured\` on one), \`<sh-bl-faq>\` → native \`details\`/\`summary\`, \`<sh-bl-team>\` → \`sh-bl-member\`, \`<sh-bl-posts>\` → \`sh-bl-post\` (\`img\`, \`time\`, \`h3 > a\`, \`p\`).
- \`<sh-bl-hero>\` takes \`eyebrow\`, \`h1\` (wrap accent words in \`em\`), \`p\`, buttons, \`small\` and an \`img\`. \`<sh-bl-split>\` takes \`h2\`, \`p\`, a \`ul\` of benefits, buttons and an \`img\` (class \`reverse\` flips it). \`<sh-bl-cta>\`, \`<sh-bl-newsletter>\` (a \`form\` with an \`sh-form-field\` and a button), \`<sh-bl-contact>\` (a \`ul\` of \`sh-icon\` rows and a \`form\`) and \`<sh-bl-logos>\` (a caption \`p\` and \`span logo\` marks) work the same way.
- Site chrome: \`<sh-bl-banner dismissible>\` on top, \`<sh-bl-header>\` inside a \`<header>\` (\`a logo\`, a \`nav\` of links with \`aria-current="page"\` on the current one, buttons marked \`actions\`; it collapses into a menu by itself), the blocks inside \`<main>\`, and \`<sh-bl-footer>\` inside a \`<footer>\` (\`a logo\`, \`p\`, one \`nav\` per link column with an \`h3\`, \`small\` legal, \`div social\`).
- Blocks own their outer rhythm and max width (\`--block-mw\`, \`--block-py\`, \`--block-px\`) and reflow at their own width with container queries: never add margins or media queries around them.
- Every block takes \`variant="type-b" | "type-c"\`; accent blocks also take \`color\`. Alternate variants down the page for rhythm (e.g. a \`type-b\` split hero, a \`type-c\` stats band, a \`type-b\` solid CTA). A project default goes in ShipConfig, e.g. \`{ blockHeader: { variant: 'type-c' } }\`.`,
          },
        },
      ],
    };
  }

  throw new Error(`Prompt ${name} not found`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error('ShipUI MCP Server running on stdio');
