/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RESELLER_URL?: string;
  readonly VITE_LICENSE_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
