# ytm-playlist-dl 仕様書

## 概要
YouTube Music の公開プレイリストを連番付きでダウンロードし、音量を統一する
Go 製 CLI / Web UI ツール。

## 依存関係
- Go 1.26+（ビルド時。Wails v3 の要件）
- yt-dlp（スタンドアロンバイナリ）
- ffmpeg / ffprobe（音量処理・メタデータ埋め込みに使用）

同梱バンドル版には yt-dlp / ffmpeg / ffprobe を含めることができる。
Go 版は yt-dlp をサブプロセスとして実行する。Python ランタイムは不要。
Web UI は Go 標準ライブラリの HTTP サーバーで動作し、静的ファイルは
バイナリに埋め込まれる。デスクトップ版は Wails v3 の purego バックエンドを使う。

## ディレクトリ構成
```text
ytm-playlist-dl/
├── cmd/
│   ├── ytm-playlist-dl/       # CLI エントリポイント
│   ├── ytm-playlist-dl-web/   # Web UI エントリポイント
│   └── ytm-playlist-dl-desktop/ # Wails v3 デスクトップ版
├── internal/
│   ├── archive/               # ZIP 作成
│   ├── binmgr/                # yt-dlp / ffmpeg / ffprobe の探索
│   ├── cli/                   # 引数解析・対話モード
│   ├── config/                # JSON 設定
│   ├── downloader/            # yt-dlp 連携・ファイル収集・並列処理
│   ├── depupdate/             # yt-dlp の更新
│   ├── playlistexport/        # M3U / CSV / JSON 出力
│   ├── ytdlp/                 # yt-dlp 実行・JSON/進捗解析
│   ├── normalizer/            # EBU R128 / ReplayGain
│   ├── manifest/              # 正規化済み記録
│   ├── model/                 # オプション・結果・イベント
│   ├── report/                # JSON レポート・ログ
│   ├── service/               # CLI/Web 共通パイプライン
│   ├── testutil/              # テスト用ヘルパー
│   ├── urlutil/               # URL 正規化・ファイル名サニタイズ
│   └── webui/                 # HTTP API・ジョブ管理
├── scripts/
│   ├── build-bundle.sh        # 同梱配布アーカイブの生成
│   ├── build-windows-installer.sh # NSIS インストーラの生成
│   └── build-linux-packages.sh # deb / rpm / AppImage の生成
├── packaging/
│   ├── windows/installer.nsi  # Windows インストーラ定義
│   └── linux/ytm-playlist-dl.desktop
├── web/
│   ├── embed.go               # 静的ファイルの埋め込み
│   └── static/                # HTML / CSS / JavaScript
├── LICENSE                    # このプロジェクトの MIT ライセンス
├── LICENSES/                  # 第三者ライセンス全文
├── THIRD_PARTY_NOTICES.md
├── go.mod
├── go.sum
├── .github/workflows/ci.yml
├── .github/workflows/release.yml
└── SPEC.md
```

## 機能一覧

### 1. プレイリスト・動画ダウンロード
- yt-dlp で公開プレイリストを取得
- 単体動画、Shorts、youtu.be リンクにも対応
- 認証不要の公開コンテンツのみ対応
- 音声のみを抽出
- `--start` / `--end` で範囲指定（プレイリスト時）

### 2. 連番ファイル名
- `01_Title.flac` 形式
- 単体動画は `01_` 固定
- `num_title` / `num_artist_title`
- `--template-string` による任意の yt-dlp テンプレート
- 100曲以上も自然順で扱う

### 3. 出力形式
- FLAC（デフォルト）/ MP3 / original
- `--audio-quality` で MP3 ビットレート指定
- 拡張子は形式に追従

### 4. 音量正規化（EBU R128 アルバムモード）
- プレイリスト全体を解析し、統一的に補正
- 1パス目: 全ファイルのラウドネス計測
- 2パス目: 計測値に基づく一括ゲイン適用
- `--loudness`（-30〜-5 LUFS、既定 -14）
- `--normalize-jobs` で解析・適用を並列化
- アルバムモードで original 形式を使う場合は再エンコード

### 5. ReplayGainタグ方式
- `--replaygain`
- 再エンコードせず `-c copy` でタグのみ付与
- トラック/アルバムのゲイン・ピークを書き込む

### 6. 正規化済みの再利用
- `.ytm-playlist-dl.manifest.json` に記録
- サイズ・更新時刻・モード・ターゲットが一致する場合はスキップ
- `--force-normalize` で強制再処理

### 7. 再開・部分ファイル
- 既存ファイルは yt-dlp が再利用
- `.part` / `.part-FragN` / `.ytdl` を開始時に削除

### 8. 失敗曲の継続
- `--keep-going`
- 失敗メッセージを収集してレポートに記録
- 部分失敗時の終了コードは `2`

### 9. 並列処理
- `--jobs N`: 複数トラックを並列ダウンロード
  - プレイリスト情報を1回取得し、各曲の直接URLをワーカーに渡す
- `--concurrent-fragments N`: 曲内のフラグメント並列数
- `--normalize-jobs N`: ffmpeg 解析・適用の並列数

### 10. メタデータ・カバーアート
- `--embed-metadata`
- `--embed-thumbnail`

### 11. 確認・レポート
- `--list-tracks`
- `--dry-run`
- `--report-file PATH`
- `--log-file PATH`
- `--json`
- レポートにはオプション、プレイリスト、成功/失敗、正規化結果を含む

### 12. 設定ファイル
- JSON 形式
- 既定: `~/.config/ytm-playlist-dl/config.json`
- `XDG_CONFIG_HOME` / `YTM_PLAYLIST_DL_CONFIG` / `--config`
- `--save-config`

### 13. Web UI
- `--web` または `ytm-playlist-dl-web`
- 既定 `http://127.0.0.1:8765/`
- プレイリスト情報、設定、ダウンロード、ドライラン、進捗、レポート
- 温かみのあるレトロな紙面風デザイン
- 静的ファイルは `embed` でバイナリに同梱

### 14. ビルド・CI
- CGO 不要（CLI / Web）
- デスクトップ版は Wails v3 purego で CGO 不要
- `go test ./...`
- `go test -race ./...`
- `go vet ./...`
- gofmt チェック
- GitHub Actions（Go 1.26 / 1.27）

### 15. ポータブルバンドル
- `scripts/build-bundle.sh` で yt-dlp / ffmpeg / ffprobe を同梱
- Linux amd64/arm64、macOS amd64/arm64、Windows amd64
- 実行ファイル隣の `bin/` を自動探索
- 探索順:
  1. 明示パス
  2. 環境変数
  3. 実行ファイルと同じディレクトリ
  4. 実行ファイル隣の `bin/`
  5. カレントディレクトリ / `./bin/`
  6. `PATH`
- GitHub Actions の `Build and release` ワークフローで生成可能
- 同梱する ffmpeg のライセンスに応じて `LICENSES/` と
  `THIRD_PARTY_NOTICES.md` を同梱する

### 16. ZIP出力
- `--zip` で出力フォルダを ZIP にまとめる
- ZIP は出力フォルダの親に `<タイトル>.zip` として作成
- 元のフォルダは残す
- レポートに `archive_path` を記録
- Web UI では「ZIPにまとめる」で指定し、完了後にダウンロード可能
- `GET /api/jobs/<id>/archive` で ZIP を取得

### 17. デスクトップ版（Wails v3）
- `cmd/ytm-playlist-dl-desktop` でネイティブウィンドウを表示
- 既存の Web UI / API / サービス層をそのまま利用
- Wails v3.1 の purego バックエンドで CGO なしビルド
- 既定のローカルビルド: `CGO_ENABLED=0 go build -tags purego,production`（Linux は GTK4 / WebKitGTK 6.0）
- Linux の GTK3 / WebKit2GTK 4.1 向け: `--gtk3` または `-tags purego,gtk3,production`
- Windows: WebView2、macOS: WKWebView
- GitHub Releases の Linux 版は GTK3 バックエンドでビルド
- deb / rpm は GTK3 / WebKit2GTK 4.1 のランタイム依存を宣言（パッケージングには `--gtk3` バンドルを使用）
- 出力フォルダ選択ダイアログ
- 出力フォルダ / ZIP / プレイリスト一覧を開く
- アプリケーションメニュー / システムトレイ
- ウィンドウを閉じるとトレイへ格納
- ウィンドウサイズ・位置の記憶
- ログイン時に起動
- 完了 / 失敗の通知
- URL のドラッグ＆ドロップ、最近使ったURL
- ダウンロード速度 / 残り時間表示
- ジョブのキャンセル / 同じ設定で再実行
- ジョブ履歴の永続化
- yt-dlp の更新
- GitHub Releases による自動アップデート
- Windows NSIS インストーラ
- Linux deb / rpm / AppImage
- macOS は今回の配布・自動更新・インストーラ対象外
- `scripts/build-bundle.sh --desktop` で yt-dlp / ffmpeg 同梱可能

### 18. リリース
- `.github/workflows/release.yml`
- タグ `v*` の push で Linux / Windows のバンドルを生成
- Linux deb / rpm（GTK3 / WebKit2GTK 4.1 のランタイム依存を宣言）、Windows インストーラ
- AppImage は `scripts/build-linux-packages.sh` で手動生成可能（GTK3 バンドルを使用）
- 更新用の裸バイナリ、`SHA256SUMS`、SBOM を生成
- `SHA256SUMS` はすべての `ytm-playlist-dl-*` リリースアセットを対象
- GitHub Release を自動作成
- 更新用アセット（自動更新専用。手動ダウンロード用ではない）:
  - `ytm-playlist-dl-desktop-update-linux-amd64`
  - `ytm-playlist-dl-desktop-update-linux-arm64`
  - `ytm-playlist-dl-desktop-update-windows-amd64.exe`
  - `SHA256SUMS`

### 19. 診断・依存更新
- `--doctor` で yt-dlp / ffmpeg / ffprobe の解決パスとバージョンを表示
- `--update-ytdlp` で公式の最新版を取得
- SHA-256 チェックサム検証とアトミック置換
- デスクトップのメニュー / トレイからも更新可能

### 20. プレイリスト一覧出力
- `--export none|m3u|csv|json`
- 出力フォルダに `playlist.m3u` / `playlist.csv` / `playlist.json`
- レポートに `export_path` を記録
- Web API `GET /api/jobs/<id>/export`

## CLI

```text
ytm-playlist-dl [options] [url]

--format {flac,mp3,original}
--template {num_title,num_artist_title}
--template-string TEMPLATE
--loudness LUFS
--output DIR
--normalize-mode {album,replaygain,off}
--no-normalize / --replaygain
--force-normalize
--start N / --end N
--keep-going
--audio-quality QUALITY
--embed-metadata / --embed-thumbnail
--jobs N / --normalize-jobs N / --concurrent-fragments N
--dry-run / --list-tracks
--report-file PATH / --log-file PATH / --json
--zip / --export none|m3u|csv|json
--config PATH / --save-config
--web / --host HOST / --port PORT / --open-browser
--yt-dlp PATH / --ffmpeg PATH
--doctor / --update-ytdlp
--version
```

URL 省略時は対話モード。`--web` 指定時は Web UI を起動する。

## Web API

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | `/` | Web UI |
| GET | `/api/config` | 既定値・設定ファイル |
| POST | `/api/config` | 設定保存 |
| POST | `/api/info` | プレイリスト情報取得 |
| POST | `/api/jobs` | ジョブ開始 |
| GET | `/api/jobs` | ジョブ一覧 |
| GET | `/api/jobs/<id>` | ジョブ状態・進捗イベント |
| GET | `/api/jobs/<id>/report` | JSON レポート |
| GET | `/api/jobs/<id>/archive` | ZIP アーカイブ |
| GET | `/api/jobs/<id>/export` | M3U / CSV / JSON |
| POST | `/api/jobs/<id>/cancel` | ジョブキャンセル |
| GET | `/health` | ヘルスチェック |

デスクトップ版のみ:

| メソッド | パス | 内容 |
| --- | --- | --- |
| GET | `/api/desktop/info` | デスクトップ判定・バージョン |
| POST | `/api/desktop/choose-directory` | 出力フォルダ選択 |
| POST | `/api/desktop/open` | フォルダ / ファイルを開く |
| POST | `/api/desktop/update` | アプリ更新確認 |
| POST | `/api/desktop/update-ytdlp` | yt-dlp 更新 |

## 処理フロー

```text
cli / webui
  │
  ├── 1. オプション検証（model.Options.Validate）
  │
  ├── 2. service.Service.Execute
  │     ├── yt-dlp でプレイリスト情報取得
  │     ├── list_tracks / dry_run はここで終了
  │     ├── downloader
  │     │     ├── 範囲指定・並列・リトライ
  │     │     ├── メタデータ / サムネイル / 音質
  │     │     └── 進捗イベント
  │     ├── normalizer（off 以外）
  │     │     ├── マニフェスト確認・スキップ
  │     │     ├── アルバムモード
  │     │     └── ReplayGain
  │     └── report
  │
  └── 3. 結果表示（CLI / Web UI）
```

## エラーハンドリング・終了コード
- 無効なURL（プレイリストIDなし・非対応ホスト） → エラー
- ネットワークエラー → yt-dlp のリトライ + 外側のリトライ
- 部分ファイル → `.part` / `.part-FragN` / `.ytdl` を開始時に削除
- yt-dlp 未検出 → `--yt-dlp` または PATH を案内
- ffmpeg/ffprobe 未検出 → インストールを案内
- 終了コード:
  - `0`: 成功
  - `1`: 致命的エラー
  - `2`: 一部の曲が失敗

## テスト
- 標準 `testing` パッケージ
- 偽の `yt-dlp` / `ffmpeg` / `ffprobe` スクリプトによる統合テスト
- URL正規化、設定、オプション、マニフェスト、レポート
- ダウンロード（直列・並列・keep-going）
- アルバム正規化・ReplayGain・マニフェストスキップ
- CLI 引数解析
- Web API / ジョブ管理

```bash
go test ./...
go test -race ./...
go vet ./...
```

## 注意事項
- 著作権で保護されたコンテンツは個人視聴目的でのみ使用すること
- YouTube Music の仕様変更により動作しなくなる可能性がある
- FLAC 出力でも元音源以上の音質にはならない
- original 形式のアルバム正規化では再エンコードされる
- yt-dlp / ffmpeg は外部依存

## ライセンス
- このリポジトリの自作コード: MIT License（`LICENSE`）
- yt-dlp: Unlicense（`LICENSES/yt-dlp-Unlicense.txt`）
- FFmpeg / ffprobe: GPL-3.0 または LGPL-2.1（ビルドによる。
  `LICENSES/FFmpeg-GPLv3.txt`、`LICENSES/FFmpeg-LGPLv2.1.txt`）
- Go runtime: BSD-3-Clause（`LICENSES/Go-BSD-3-Clause.txt`）
- Wails v3: MIT（`LICENSES/Wails-MIT.txt`）
- ebitengine/purego: Apache-2.0（`LICENSES/purego-Apache-2.0.txt`）
- godbus/dbus: BSD-2-Clause
- go-ole: MIT
- coder/websocket: ISC
- golang.org/x/sys, x/term, x/mod: BSD-3-Clause
- github.com/spf13/pflag: BSD-3-Clause
  （`LICENSES/pflag-BSD-3-Clause.txt`）

ポータブル配布物には `LICENSE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/` を
同梱する。FFmpeg の GPL ビルドを再配布する場合は、対応するソースコードの
提供など GPL の条件を満たすこと。
