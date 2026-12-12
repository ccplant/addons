# Code review addon

特定の GitHub repository に対し、PR 作成、label 付与、PR comment を契機に ccplant session を開始する frontend-only addon です。session message は引数なしの skill slash command だけを受け付け、自由文は broker payload に入りません。

## Security boundary

- ccplant API、cookie、token、webhook secret を直接読みません。
- `postMessage` は build 時に固定した ccplant origin だけを送受信先にします。
- timeout retry は同じ request ID を再利用し、trusted broker の重複排除に委ねます。
- `/.well-known/ccplant-addon.json` で必要な capability と tag policy を宣言します。ccplant は登録時と実行時にこの manifest を取得し、承認済み digest と一致する場合だけ broker を有効にします。
- 必要な capability は、この addon が作成した review Webhook の一覧表示に使う `webhooks.read`、作成に使う `webhooks.create`、profile 選択に使う `session-profiles.read` だけです。
- profile 一覧は trusted broker が `id`, `name`, `description`, scope metadata だけに削減します。profile config や secret は addon に返りません。
- GitHub webhook secret は trusted ccplant shell に一度だけ表示されます。
- 作成対象は Webhook 1 component だけなので、複数 resource 間の partial state や cleanup は発生しません。

## Develop and verify

```bash
cd addons/code-review
npm test
CCPLANT_PARENT_ORIGIN=https://ccplant.example.com npm run build
```

`dist/headers.conf` には、その origin だけを許可する `frame-ancestors` と、`connect-src 'none'` を含む CSP が生成されます。
Cloudflare Workers Static Assets 用の `dist/_headers` も同じポリシーで生成されます。
permission manifest は `dist/.well-known/ccplant-addon.json` に出力されます。権限または tag policy を変更した場合、利用者は ccplant 上で新しい manifest を再承認する必要があります。

### Cloudflare Workers

専用 Worker へ静的assetsをデプロイできます。必ず対象ccplant originを固定してbuildしてからdeployしてください。

```bash
CCPLANT_PARENT_ORIGIN=https://ccplant.example.com npm run build
npm run deploy
```

`wrangler.jsonc` は addon 専用の `workers.dev` originを作成し、`dist/` だけを公開します。`headers.conf` はCloudflareへuploadされません。

## Image and deployment

parent origin を image build 時に固定します。tag で deploy せず、生成された digest と provenance を検証して使います。

```bash
docker build --build-arg CCPLANT_PARENT_ORIGIN=https://ccplant.example.com -t ghcr.io/ccplant/code-review-addon:VERSION .
docker inspect --format='{{index .RepoDigests 0}}' ghcr.io/ccplant/code-review-addon:VERSION
```

1. `deploy/base.yaml` の zero digest を release digest に置換します。
2. ingress host と TLS を addon 専用 origin へ設定します。
3. `catalog.example.yaml` の origin、digest、signer を実値にして ccplant の `backend.config.addons` へ登録します。

manifest は専用 namespace、token を mount しない ServiceAccount、Restricted security context、read-only root filesystem、capability drop、default-deny ingress/egress を定義します。`allow-addon-gateway` の namespace selector は利用中の gateway namespace に合わせてください。
