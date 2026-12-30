import { z } from "zod";

// Zod は、検査を速くするコードを組み立てられるかを `new Function` で試す。CSP は `'unsafe-eval'` を許さないので、
// この試しが違反になる。ブラウザでは、組み立てを使わない設定にして、試さない。
z.config({ jitless: true });
