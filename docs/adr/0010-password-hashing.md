# 0010. Hash passwords with scrypt on native crypto

- Status: Accepted, pending confirmation on staging
- Date: 2026-12-27

## Context

A Worker has 10 ms of CPU per request on the Free plan, and 30 seconds by default on Paid. A password
hash is slow on purpose. workerd's default limit for PBKDF2 is 100,000 iterations, while OWASP asks
for 600,000 with SHA-256, so PBKDF2 cannot reach its recommended strength there. scrypt from
`node:crypto` runs natively under `nodejs_compat`.

Mean time per hash in local workerd (wrangler 4.160.0, Intel i5-10500, 20 runs on a busy machine):

| Algorithm                         | Time   | Memory  |
| --------------------------------- | ------ | ------- |
| scrypt N=4096, r=8, p=1           | 11 ms  | 4 MiB   |
| scrypt N=16384, r=8, p=1          | 37 ms  | 16 MiB  |
| **scrypt N=16384, r=16, p=1**     | 66 ms  | 32 MiB  |
| scrypt N=16384, r=8, p=5 (OWASP)  | 166 ms | 16 MiB  |
| scrypt N=32768, r=8, p=3 (OWASP)  | 222 ms | 32 MiB  |
| scrypt N=131072, r=8, p=1 (OWASP) | 378 ms | 128 MiB |
| PBKDF2-SHA-256, 100,000           | 48 ms  | none    |

Local workerd did not enforce the PBKDF2 limit, so local runs cannot prove what production accepts.

## Decision

Use Better Auth's scrypt: N=16384, r=16, p=1, a 64-byte key and a 16-byte random salt. It is maintained
upstream and its memory fits a 128 MB isolate. `src/features/auth/server/password.ts` is the only
place that chooses it.

It costs less than OWASP's scrypt recommendations. The 12-character minimum, accounts by invitation
only and the attempt limits (ADR 0009) reduce the risk but do not remove it if the database leaks.

## Consequences

- **No useful hash fits in 10 ms.** On the Free plan, signing in, accepting an invitation and resetting a
  password always exceed the documented limit. Cloudflare tolerates infrequent overruns, and
  otherwise ends the request with error 1102. Whether sign-in is reliable can only be confirmed on
  staging, by checking CPU time and `exceededCpu` outcomes in the Worker's metrics.
- If it fails there, move to Workers Paid. Do not lower the cost to fit the Free limit.
- On Paid, raising the cost to an OWASP setting is affordable. The stored format has no parameters, so
  that change must mark new hashes and keep verifying the old ones.
- Only these three requests hash. Limits are checked first, and made-up links are refused first.
