/**
 * Whether view expressions are compiled without `new Function` (WEB-10). A page whose policy
 * allows no eval (the web app) calls `compileViewsWithoutEval()` before any view is compiled; the
 * evaluator then uses the interpreter (`expression-interpreter.ts`) instead of filtrex's compiler.
 * A module of its own, so the web app's entry sets it without loading filtrex.
 */
let withoutEval = false

export function compileViewsWithoutEval(on = true): void {
  withoutEval = on
}

export function viewsCompileWithoutEval(): boolean {
  return withoutEval
}
