// onnxruntime-web's package.json "exports" hides its types; they are onnxruntime-common's API.
declare module 'onnxruntime-web' {
  export * from 'onnxruntime-common';
}
