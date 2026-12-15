// 試作12: 読み替えのフックを登録する。プロセスごとに1つの案だけを使う（run.mjs は案ごとに子プロセスを立てる）。
import { register } from 'node:module';

export function useVariant(name) {
  register('./hooks.mjs', import.meta.url, { data: { variant: name } });
}
