import type { D1Database, ExecutionContext } from '@cloudflare/workers-types';
declare global {
  namespace App {
    interface Platform {
      ctx: ExecutionContext;
      env: { DB: D1Database };
    }
  }
}
export {};
