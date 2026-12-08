import contentStyles from './content.css?raw';

// Stylesheets cannot cross a shadow boundary. Inside a ShadowRoot, read the
// document's mode/theme through its host ancestry, including nested roots.
const shadowStyles = contentStyles.replace(
  /html(\[data-goooslate-(?:mode|theme)='[^']+'\])/g,
  ':host-context(html$1)'
);

export class ShadowStyleRegistry {
  private sheet: CSSStyleSheet | null = null;
  private roots = new Set<ShadowRoot>();

  ensure(root: ShadowRoot): void {
    if (!this.sheet) {
      this.sheet = new CSSStyleSheet();
      this.sheet.replaceSync(shadowStyles);
    }
    if (!root.adoptedStyleSheets.includes(this.sheet)) {
      // A constructed stylesheet also works on sites whose CSP blocks inline styles.
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, this.sheet];
    }
    this.roots.add(root);
  }

  pruneDetached(): void {
    for (const root of this.roots) {
      if (!root.isConnected) this.remove(root);
    }
  }

  clear(): void {
    for (const root of this.roots) this.remove(root);
  }

  private remove(root: ShadowRoot): void {
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter(sheet => sheet !== this.sheet);
    this.roots.delete(root);
  }
}
