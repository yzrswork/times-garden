// 試作12: 読み替えのフック。engine/life.mjs が読む './traits.mjs' だけを variant-traits.mjs に読ませる。
// 本番の engine/ は書き換えない（この読み替えは、この試作のプロセスの中でだけ効く）。
let VARIANT = 'base';

export async function initialize(data) {
  VARIANT = data?.variant ?? 'base';
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === './traits.mjs' && context.parentURL?.endsWith('/engine/life.mjs')) {
    return {
      url: new URL('./variant-traits.mjs?v=' + encodeURIComponent(VARIANT), import.meta.url).href,
      shortCircuit: true,
      format: 'module',
    };
  }
  return nextResolve(specifier, context);
}
