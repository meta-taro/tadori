// 画面のテスト用に、架空の見本を一時フォルダへ写してから tadori serve を起こす。
// テストが行を足したり直したりしても、リポジトリの見本（examples/lend-v12）は書き換わらない。
import { spawn } from 'node:child_process'
import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const port = process.argv[2] ?? '4987'
const here = import.meta.dirname
// 写す見本（既定は日本語の見本。英語の画面の写真を撮るときは TADORI_E2E_EXAMPLE=lend-v12-en）
const example = resolve(here, '../../../examples', process.env.TADORI_E2E_EXAMPLE ?? 'lend-v12')
const dir = await mkdtemp(join(tmpdir(), 'tadori-e2e-'))
await cp(example, dir, { recursive: true })
// --no-wbs：予定の表（ledger/wbs.tsv）の無い案件として開く
if (process.argv.includes('--no-wbs')) await rm(join(dir, 'ledger/wbs.tsv'), { force: true })
// 課題の並び（issue_order）を確かめる課題だけを並べる。見本の課題（並べていない課題）は「*」の位置に書いた順で入るので、ほかのテストの並びは変わらない
await appendFile(join(dir, '.tadori/daily-format.tsv'), 'key\tvalue\nissue_order\tISS-ORD-2、*、ISS-ORD-1\n', 'utf8')

// テストでは GitHub に新しい版を見に行かない（確かめる画面のテストは、返事を差し替えて見る）
// 紹介ページの写真は、写真の日付をそろえるため「今日」を決めて撮る（TADORI_E2E_TODAY=YYYY-MM-DD）
const today = process.env.TADORI_E2E_TODAY ? ['--today', process.env.TADORI_E2E_TODAY] : []
const server = spawn(process.execPath, [resolve(here, '../../cli/dist/main.js'), 'serve', dir, '--port', port, ...today], { stdio: 'inherit', env: { ...process.env, TADORI_UPDATE_CHECK: 'off', TADORI_APP_VERSION: '0.1.0' } })
const cleanup = async () => {
  server.kill()
  await rm(dir, { recursive: true, force: true })
  process.exit(0)
}
process.on('SIGINT', cleanup)
process.on('SIGTERM', cleanup)
server.on('exit', code => { void rm(dir, { recursive: true, force: true }).then(() => process.exit(code ?? 0)) })
