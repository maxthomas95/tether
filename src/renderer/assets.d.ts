declare const __APP_VERSION__: string;

// Side-effect stylesheet imports; TypeScript 6 and later check that these resolve.
declare module '*.css';

declare module '*.png' {
  const src: string;
  export default src;
}

declare module '*.jpg' {
  const src: string;
  export default src;
}

declare module '*.svg' {
  const src: string;
  export default src;
}
