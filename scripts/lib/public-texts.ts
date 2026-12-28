/**
 * GitHub に公開されている文章(Issue・PR・コメント・レビュー・Release の本文と、題と本文の編集前の内容)を集める。
 * 取得は GraphQL。取り切れない項目があれば、検査できたことにせず、例外を投げる。
 */

/** 公開されている文章 1 つ。`key` は場所(例: `issue/12/comment/345`)で、報告にも出す。 */
export interface PublicText {
  key: string;
  updatedAt: string;
  text: string;
}

export type Query = (query: string, variables: Record<string, string | null>) => unknown;

interface Connection<T> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: T[];
}

interface Edit {
  id: string;
  editedAt: string;
  /** 編集したあとの本文。削除された編集では null */
  diff: string | null;
}

interface Body {
  id: string;
  body: string;
  updatedAt: string;
  /** 編集されていなければ null */
  lastEditedAt: string | null;
}

interface Comment extends Body {
  databaseId: number;
}

interface Item extends Body {
  number: number;
  title: string;
  comments: Connection<Comment>;
  timelineItems: Connection<{ id: string; createdAt: string; previousTitle: string }>;
  reviews?: Connection<Comment>;
  reviewThreads?: Connection<{ comments: Connection<Comment> }>;
}

interface Release {
  tagName: string;
  name: string | null;
  description: string | null;
  updatedAt: string;
}

const PAGE = "pageInfo { hasNextPage endCursor }";
const body = "id body updatedAt lastEditedAt";
const comments = (first: number) => `(first: ${first}) { ${PAGE} nodes { databaseId ${body} } }`;
const item = `number title ${body}
  timelineItems(itemTypes: [RENAMED_TITLE_EVENT], first: 50) { ${PAGE} nodes { ... on RenamedTitleEvent { id createdAt previousTitle } } }
  comments${comments(100)}`;

const listQuery = (field: string, first: number, fields: string) =>
  `query($owner: String!, $name: String!, $after: String) { repository(owner: $owner, name: $name) {
    list: ${field}(first: ${first}, after: $after) { ${PAGE} nodes { ${fields} } } } }`;

const ISSUES = listQuery("issues", 50, item);
const PULLS = listQuery(
  "pullRequests",
  25,
  `${item}
  reviews${comments(50)}
  reviewThreads(first: 50) { ${PAGE} nodes { comments${comments(50)} } }`,
);
const COMMIT_COMMENTS = listQuery("commitComments", 100, `databaseId ${body}`);
const RELEASES = listQuery("releases", 100, "tagName name description updatedAt");

function listAll<T>(query: Query, text: string, owner: string, name: string): T[] {
  const found: T[] = [];
  let after: string | null = null;
  for (;;) {
    const page = query(text, { owner, name, after }) as { data?: { repository?: { list?: Connection<T> } } };
    const list = page.data?.repository?.list;
    if (!list) throw new Error("GitHub の応答の形が合いません");
    found.push(...list.nodes);
    if (!list.pageInfo.hasNextPage) return found;
    if (list.pageInfo.endCursor === null || list.pageInfo.endCursor === after)
      throw new Error("GitHub の一覧の続きを取れません");
    after = list.pageInfo.endCursor;
  }
}

/** 入れ子の一覧。1 回で取り切れないときは、検査の漏れになるので止める。 */
function whole<T>(connection: Connection<T> | null | undefined, key: string): T[] {
  if (!connection) return [];
  if (connection.pageInfo.hasNextPage) throw new Error(`件数が多く、取り切れない項目があります: ${key}`);
  return connection.nodes;
}

/** 1 回の問い合わせで編集履歴を取る件数。 */
const EDITS_PER_QUERY = 50;

/**
 * 編集されたものだけの、編集履歴を取る。一覧の入れ子で全件ぶんを聞くと、GitHub の 1 時間あたりの上限をすぐに使い切る。
 */
function editsOf(query: Query, edited: Map<string, string>): Map<string, Edit[]> {
  const found = new Map<string, Edit[]>();
  const ids = [...edited.keys()];
  for (let i = 0; i < ids.length; i += EDITS_PER_QUERY) {
    const chunk = ids.slice(i, i + EDITS_PER_QUERY);
    const text = `query { nodes(ids: ${JSON.stringify(chunk)}) { ... on Comment { id userContentEdits(first: 100) { ${PAGE} nodes { id editedAt diff } } } } }`;
    const page = query(text, {}) as {
      data?: { nodes?: ({ id: string; userContentEdits: Connection<Edit> | null } | null)[] };
    };
    for (const node of page.data?.nodes ?? [])
      if (node) found.set(node.id, whole(node.userContentEdits, edited.get(node.id) ?? node.id));
  }
  for (const [id, key] of edited) if (!found.has(id)) throw new Error(`編集履歴を取れない項目があります: ${key}`);
  return found;
}

/** 公開されている文章をすべて集める。本文が空のものは除く。 */
export function collectPublicTexts(query: Query, owner: string, name: string): PublicText[] {
  const texts: PublicText[] = [];
  const bodies: { key: string; value: Body }[] = [];
  const addBody = (key: string, value: Body, title?: string) => {
    texts.push({
      key,
      updatedAt: value.updatedAt,
      text: title === undefined ? value.body : `${title}\n\n${value.body}`,
    });
    bodies.push({ key, value });
  };
  const addComments = (key: string, kind: string, list: Comment[]) => {
    for (const c of list) addBody(`${key}/${kind}/${c.databaseId}`, c);
  };
  const addItem = (key: string, value: Item) => {
    addBody(key, value, value.title);
    for (const t of whole(value.timelineItems, key))
      texts.push({ key: `${key}/title/${t.id}`, updatedAt: t.createdAt, text: t.previousTitle });
    addComments(key, "comment", whole(value.comments, key));
    addComments(key, "review", whole(value.reviews, key));
    for (const t of whole(value.reviewThreads, key)) addComments(key, "review-comment", whole(t.comments, key));
  };

  for (const i of listAll<Item>(query, ISSUES, owner, name)) addItem(`issue/${i.number}`, i);
  for (const p of listAll<Item>(query, PULLS, owner, name)) addItem(`pr/${p.number}`, p);
  addComments("commit", "comment", listAll<Comment>(query, COMMIT_COMMENTS, owner, name));
  for (const r of listAll<Release>(query, RELEASES, owner, name))
    texts.push({
      key: `release/${r.tagName}`,
      updatedAt: r.updatedAt,
      text: `${r.name ?? ""}\n\n${r.description ?? ""}`,
    });

  const edits = editsOf(
    query,
    new Map(bodies.filter(({ value }) => value.lastEditedAt !== null).map(({ key, value }) => [value.id, key])),
  );
  // いまの本文と同じ編集は、いまの本文の検査で足りる
  for (const { key, value } of bodies)
    for (const e of edits.get(value.id) ?? [])
      if (e.diff !== null && e.diff !== value.body)
        texts.push({ key: `${key}/edit/${e.id}`, updatedAt: e.editedAt, text: e.diff });
  return texts.filter((t) => t.text.trim() !== "");
}
