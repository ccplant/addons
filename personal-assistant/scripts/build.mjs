import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(root, 'src')
const output = resolve(root, 'dist')
const parentOrigin = process.env.CCPLANT_PARENT_ORIGIN || 'https://ccplant.example.com'
if (new URL(parentOrigin).origin !== parentOrigin) throw new Error('CCPLANT_PARENT_ORIGIN must be an exact HTTPS origin')
if (!/^https:[/][/][a-z0-9.-]+(:[0-9]+)?$/.test(parentOrigin)) throw new Error('Expected an HTTPS hostname and optional port')

await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })
await cp(source, output, { recursive: true })
await cp(resolve(root, 'vendor/ccplant.css'), resolve(output, 'ccplant.css'))
const htmlPath = resolve(output, 'index.html')
const html = await readFile(htmlPath, 'utf8')
await writeFile(htmlPath, html.replace('__CCPLANT_PARENT_ORIGIN__', parentOrigin))
const contentSecurityPolicy = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors ${parentOrigin}`
await writeFile(resolve(output, 'headers.conf'), `add_header Content-Security-Policy "${contentSecurityPolicy}" always;\nadd_header Referrer-Policy "no-referrer" always;\nadd_header X-Content-Type-Options "nosniff" always;\n`)
await writeFile(resolve(output, '_headers'), `/*\n  Content-Security-Policy: ${contentSecurityPolicy}\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()\n`)
await writeFile(resolve(output, '.assetsignore'), 'headers.conf\n')
