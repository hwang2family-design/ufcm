/**
 * GitHub Pages용 정적 빌드.
 * 정적 export는 POST 라우트를 만들 수 없으므로 src/app/api 를 잠시 치워두고 빌드한 뒤 되돌립니다.
 * 결과물(out/)에는 API 코드도, API 키도 들어가지 않습니다.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, renameSync } from 'node:fs';

const api = 'src/app/api';
const parked = 'src/.api-parked';
const moved = existsSync(api);
if (moved) renameSync(api, parked);
let code = 1;
try {
  const r = spawnSync('npx', ['next', 'build'], { stdio: 'inherit', env: { ...process.env, STATIC_EXPORT: '1' }, shell: process.platform === 'win32' });
  code = r.status ?? 1;
} finally {
  if (moved) renameSync(parked, api);
}
process.exit(code);
