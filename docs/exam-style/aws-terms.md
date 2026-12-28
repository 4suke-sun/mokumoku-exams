# AWS の用語の辞書

AWS の問題の、訳語と略語の書き方の決まりです。作問役と書き直し役が指針として読み、判定の基準(使う語と使わない語の対)と、取り込みの検査(`avoid-term`・`abbr-first-use`・`abbr-unlisted`。[作問のスタイルガイド](../question-style.md))が同じ表を使います。表が定義元で、ほかの場所に写しません。
表の形が決まっています(`packages/pipeline/src/shared/terms.ts`)。形が違うと、取り込みが「用語の辞書の誤り」で止まります。

## 使う訳語と使わない訳語

| 使う語 | 使わない語 | 対象外の語 | 条件 |
| --- | --- | --- | --- |

使わない訳語は、まだ決めていません。決めたものを、この表に足します。

## 略語と正式名称

サービス名などの略語は、1 問の中の最初の出現に、「略語(正式名称)」の形で正式名称を補います(半角の括弧で、略語との間に空白を置きません)。2 回目以降は補いません。
補う略語は、次の表に置きます。資格の試験ガイドの対象サービスの名前に出る略語は、この表か「補わない略語」の表に必ず載せます(テストが確かめます)。
どの表にもない略語を、説明なしで使った下書きは、取り込みの規則 `abbr-unlisted` が止めます。
「AWS RAM」は、メモリの RAM と分けるため、接頭辞を付けて載せます。Amazon EMR は、旧称の Amazon Elastic MapReduce を正式名称として補います。

| 略語 | 正式名称 |
| --- | --- |
| ABAC | 属性ベースのアクセスコントロール |
| ACL | アクセスコントロールリスト |
| ACM | AWS Certificate Manager |
| ACME | Automatic Certificate Management Environment |
| ALB | Application Load Balancer |
| AMI | Amazon マシンイメージ |
| AMQP | Advanced Message Queuing Protocol |
| ARC | Amazon Application Recovery Controller |
| ARN | Amazon リソースネーム |
| ASN | 自律システム番号 |
| AWSTOE | AWS Task Orchestrator and Executor |
| AZ | アベイラビリティーゾーン |
| BFD | Bidirectional Forwarding Detection |
| BYOL | ライセンス持ち込み |
| CAF | AWS Cloud Adoption Framework |
| CDC | 変更データキャプチャ |
| CDK | AWS Cloud Development Kit |
| CIDR | Classless Inter-Domain Routing |
| COE | センターオブエクセレンス |
| CORS | オリジン間リソース共有 |
| CRR | クロスリージョンレプリケーション |
| CSI | Container Storage Interface |
| CSPM | クラウドセキュリティポスチャ管理 |
| CTAS | CREATE TABLE AS SELECT |
| CVSS | Common Vulnerability Scoring System |
| DAG | 有向非巡回グラフ |
| DAX | Amazon DynamoDB Accelerator |
| DDL | データ定義言語 |
| DDoS | 分散型サービス拒否 |
| DLQ | デッドレターキュー |
| DML | データ操作言語 |
| DMS | AWS Database Migration Service |
| DR | ディザスタリカバリ |
| EBS | Amazon Elastic Block Store |
| ECR | Amazon Elastic Container Registry |
| ECS | Amazon Elastic Container Service |
| EFS | Amazon Elastic File System |
| EKS | Amazon Elastic Kubernetes Service |
| ELB | Elastic Load Balancing |
| EMR | Amazon Elastic MapReduce |
| ENI | Elastic Network Interface |
| ETL | 抽出、変換、ロード |
| GSI | グローバルセカンダリインデックス |
| HDFS | Hadoop 分散ファイルシステム |
| HMAC | ハッシュベースのメッセージ認証コード |
| HSM | ハードウェアセキュリティモジュール |
| IA | 低頻度アクセス |
| IOPS | 1 秒あたりの入出力操作数 |
| IPAM | Amazon VPC IP Address Manager |
| ISV | 独立系ソフトウェアベンダー |
| ITSM | IT サービスマネジメント |
| IaC | Infrastructure as Code |
| IdP | ID プロバイダー |
| JMS | Java Message Service |
| JWT | JSON Web Token |
| KCL | Kinesis Client Library |
| KMS | AWS Key Management Service |
| KPI | 重要業績評価指標 |
| KS | コルモゴロフ・スミルノフ |
| LLM | 大規模言語モデル |
| LSI | ローカルセカンダリインデックス |
| MCP | Model Context Protocol |
| MFA | 多要素認証 |
| MSK | Amazon Managed Streaming for Apache Kafka |
| MTU | 最大送信単位 |
| MVP | 実用最小限の製品 |
| MWAA | Amazon Managed Workflows for Apache Airflow |
| NLB | Network Load Balancer |
| NLP | 自然言語処理 |
| NVD | National Vulnerability Database |
| OAC | オリジンアクセスコントロール |
| OAI | オリジンアクセスアイデンティティ |
| OIDC | OpenID Connect |
| OSPF | Open Shortest Path First |
| OTLP | OpenTelemetry Protocol |
| PII | 個人を特定できる情報 |
| PITR | ポイントインタイムリカバリ |
| POP | ポイントオブプレゼンス |
| PPL | Piped Processing Language |
| PoC | 概念実証 |
| QMR | クエリモニタリングルール |
| RACI | 実行責任、説明責任、相談先、報告先 |
| RAG | 検索拡張生成 |
| AWS RAM | AWS Resource Access Manager |
| RBAC | ロールベースのアクセスコントロール |
| RCP | リソースコントロールポリシー |
| RCU | 読み込みキャパシティユニット |
| RDS | Amazon Relational Database Service |
| RI | リザーブドインスタンス |
| RLS | 行レベルのセキュリティ |
| ROI | 投資収益率 |
| RPO | 目標復旧時点 |
| RTO | 目標復旧時間 |
| SAM | AWS Serverless Application Model |
| SAML | Security Assertion Markup Language |
| SCP | サービスコントロールポリシー |
| SCT | AWS Schema Conversion Tool |
| SES | Amazon Simple Email Service |
| SLA | サービスレベルアグリーメント |
| SNS | Amazon Simple Notification Service |
| SPICE | Super-fast, Parallel, In-memory Calculation Engine |
| SQS | Amazon Simple Queue Service |
| SRR | 同一リージョンレプリケーション |
| SSM | AWS Systems Manager |
| STS | AWS Security Token Service |
| SWF | Amazon Simple Workflow Service |
| TDE | 透過的なデータ暗号化 |
| TOTP | 時間ベースのワンタイムパスワード |
| TTL | 有効期限 |
| VDI | 仮想デスクトップインフラストラクチャ |
| WAF | Web Application Firewall |
| WCU | 書き込みキャパシティユニット |
| WLM | ワークロード管理 |
| WORM | Write Once Read Many |
| XSS | クロスサイトスクリプティング |

## 補わない略語

よく使われるので、正式名称を補わない略語です。1 行に、読点で区切って並べます。

| 略語 | 種類 |
| --- | --- |
| EC2、S3、IAM、VPC、AWS、FSx、MQ、IoT | AWS のサービスと機能 |
| AI、ML、API、APIs、CLI、SDK、ID、DB、SQL、MySQL、NoSQL、DBMS、IT、OS、UI、PC、PDF、URL、URI、UUID、IP、TCP、UDP、DNS、HTTP、HTTPS、TLS、SSL、SSH、FTP、FTPS、SFTP、SMB、NFS、NAS、SAN、VPN、NAT、BGP、CNAME、AAAA、REST、JSON、XML、CSV、YAML、ZIP、ASCII、CPU、GPU、SSD、HDD、VM、IDE、FIFO、SMS、CA、CI、CD、QA、IPv4、IPv6、NFSv3、JDBC、JVM、POSIX、YARN、ORC、MD5、RSA、PKCS、LDAPS、AJAX、CAPTCHA、HVM、JCE、CNG、KSP、OSS | 一般の IT 用語 |
| ISO、IEC、SOC、PCI、DSS、HIPAA、FIPS | 規格と認証制度 |
| CIO、CTO、CFO、CDO、CRO、GDP、EC、BI | 役職と一般の語 |
| KB、MB、GB、TB、PB、KiB、MiB、GiB、TiB、USD、GMT、UTC | 単位 |

## 略語ではない大文字の語

略語ではないので、補わない語です。命令と設定の値は、新しく書くときはコードで書きます。

| 語 | 種類 |
| --- | --- |
| SELECT、AS、INSERT、UPDATE、DELETE、CREATE、ALTER、TABLE、COLUMNS、SHOW、COPY、UNLOAD、VACUUM、ANALYZE、TRUNCATE、CAST、TRIM、UNPIVOT、LIMIT、BETWEEN、AND、OR、NOT、INTO、FULL、ALL、INCLUDE、EXTERNAL、LOCATION、DEFAULT、DISTSTYLE、EVEN、SEQUENTIAL、VARCHAR、CHAR、INTEGER、GET、PUT、POST、HEAD、OPTIONS | 命令と構文 |
| ALARM、OK、FAILED、SUCCEEDED、STOPPED、UNHEALTHY、HIGH、STANDARD、CLASSIC、CUSTOM、LATEST、TOKEN、REQUEST、TEXT、PATH、FFFF | 状態と設定の値 |
| NET、US、RA3、RG、V2、V3、QL、AS2、ONTAP、OUTPOSTS、AMD、AD | 名前の一部 |
