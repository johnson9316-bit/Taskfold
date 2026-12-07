// @vitest-environment jsdom
// 只读渲染（卡片详情 / 评论）：放行卡片图片，其余一律丢弃；渲染后异步补图。
import { html, render } from "lit";
import { marked } from "marked";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hydrateMarkdownImages,
  markdownSummaryText,
  plainTextFromMarkdown,
  renderTaskfoldMarkdown,
} from "@taskfold/ui/lib/markdown.js";

const ID = "0d2f6c1e-9a4b-4c3d-8e5f-1a2b3c4d5e6f";
const REF = `../attachments/${ID}/img-lq3x9a-1f2e3d.png`;

const containers: HTMLElement[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const container of containers.splice(0)) {
    container.remove();
  }
});

function mount(
  markdown: string,
  resolve?: (ref: string) => Promise<string | undefined>,
  options: { documentImages?: boolean } = {},
) {
  const container = document.createElement("article");
  document.body.append(container);
  containers.push(container);
  render(
    html`<div class="taskfold-markdown" ${hydrateMarkdownImages(resolve)}>${renderTaskfoldMarkdown(markdown, options)}</div>`,
    container,
  );
  return container;
}

describe("renderTaskfoldMarkdown：图片净化", () => {
  it("卡片图片引用 → img[data-tf-ref]，不留 src（浏览器不会去请求）", () => {
    const container = mount(`![截图](${REF})`);
    const image = container.querySelector("img")!;
    expect(image.getAttribute("data-tf-ref")).toBe(REF);
    expect(image.hasAttribute("src")).toBe(false);
    expect(image.getAttribute("alt")).toBe("截图");
  });

  it.each([
    ["外链", "![x](https://evil.example/track.png)"],
    ["data URL", "![x](data:image/png;base64,AAAA)"],
    ["别的相对路径", "![x](./images/a.png)"],
    ["路径穿越", `![x](../attachments/${ID}/../../config.yml)`],
    ["svg", `![x](../attachments/${ID}/a.svg)`],
    ["脚本事件", '<img src="x" onerror="alert(1)">'],
    ["javascript:", '<img src="javascript:alert(1)">'],
  ])("%s：整张图丢掉", (_name, markdown) => {
    const container = mount(markdown);
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toContain("onerror");
  });

  it("只留 alt / title，其余属性（srcset、style、onload）全部清掉", () => {
    const container = mount(
      `<img src="${REF}" srcset="https://evil.example/a.png 2x" style="width:9999px" onload="alert(1)" title="说明" alt="a">`,
    );
    const image = container.querySelector("img")!;
    expect(image.getAttributeNames().toSorted()).toEqual(["alt", "data-tf-ref", "title"]);
  });

  it("用户自己写的 data-tf-ref 不会被带过来", () => {
    const container = mount(`<img src="https://evil.example/x.png" data-tf-ref="${REF}">`);
    expect(container.querySelector("img")).toBeNull();
  });

  it("其他危险标签仍被净化", () => {
    const container = mount("<script>alert(1)</script><iframe src='https://x'></iframe><button>b</button>文字");
    expect(container.querySelector("script, iframe, button")).toBeNull();
    expect(container.textContent).toContain("文字");
  });
});

describe("renderTaskfoldMarkdown：资料库文档图片（documentImages）", () => {
  it("默认（卡片 notes）不认相对文档的图片路径", () => {
    expect(mount("![x](images/a.png)").querySelector("img")).toBeNull();
  });

  it("开启后放行相对路径（含编码的中文目录），引用挪到 data-tf-ref，不留 src", () => {
    const container = mount("![a](images/a.png) ![b](%E9%9C%80%E6%B1%82.assets/img-1-000000.png)", undefined, {
      documentImages: true,
    });
    const images = [...container.querySelectorAll("img")];
    expect(images.map((image) => image.getAttribute("data-tf-ref"))).toEqual([
      "images/a.png",
      "%E9%9C%80%E6%B1%82.assets/img-1-000000.png",
    ]);
    expect(images.every((image) => !image.hasAttribute("src"))).toBe(true);
  });

  it.each([
    ["外链", "![x](https://evil.example/a.png)"],
    ["协议地址", "![x](data:image/png;base64,AAAA)"],
    ["绝对路径", "![x](/etc/a.png)"],
    ["协议相对", "![x](//evil.example/a.png)"],
    ["svg", "![x](a.svg)"],
    ["编码的反斜杠", "![x](a%5C..%5Cb.png)"],
    ["带查询串", "![x](a.png?token=1)"],
  ])("开启后仍拒绝：%s", (_name, markdown) => {
    expect(mount(markdown, undefined, { documentImages: true }).querySelector("img")).toBeNull();
  });

  it("开启只影响这一次渲染：之后默认渲染又不认", () => {
    mount("![x](images/a.png)", undefined, { documentImages: true });
    expect(mount("![x](images/a.png)").querySelector("img")).toBeNull();
  });
});

describe("hydrateMarkdownImages", () => {
  it("渲染提交后给没有 src 的图补上 data URL", async () => {
    const resolve = vi.fn(async () => "data:image/png;base64,AAAA");
    const container = mount(`![a](${REF})`, resolve);

    await vi.waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA"));
    expect(resolve).toHaveBeenCalledWith(REF);
    expect(container.querySelector("img")?.dataset.state).toBe("ready");
  });

  it("取不到 / 抛错 / 没给 resolver：标为 error，不抛出", async () => {
    const missing = mount(`![a](${REF})`, async () => undefined);
    const failing = mount(`![a](${REF})`, async () => {
      throw new Error("boom");
    });
    const noResolver = mount(`![a](${REF})`);

    await vi.waitFor(() => {
      expect(missing.querySelector("img")?.dataset.state).toBe("error");
      expect(failing.querySelector("img")?.dataset.state).toBe("error");
      expect(noResolver.querySelector("img")?.dataset.state).toBe("error");
    });
  });
});

describe("plainTextFromMarkdown", () => {
  it("去掉图片引用只留 alt，其他文字原样", () => {
    expect(plainTextFromMarkdown(`前 ![截图](${REF}) 后`)).toBe("前 截图 后");
    expect(plainTextFromMarkdown(`![](${REF})`)).toBe("");
    expect(plainTextFromMarkdown("普通 [链接](https://x.com) 不动")).toBe("普通 [链接](https://x.com) 不动");
  });
});

describe("markdownSummaryText", () => {
  it("去除标题、列表、粗斜体、链接与 <br /> 等原始语法，只输出简洁纯文本", () => {
    const raw = `## 标题\n\n<br />\n\n1. **第一项** [文档](https://x.com) \`code\`\n2. 前 ![截图](${REF}) 后`;
    expect(markdownSummaryText(raw)).toBe("标题 第一项 文档 code 前 截图 后");
    expect(markdownSummaryText(`![](${REF})`)).toBe("");
    expect(markdownSummaryText("来源 https\\://a.com/x\\?p=1\\&q=2")).toBe("来源 https://a.com/x?p=1&q=2");
  });
});

describe("renderTaskfoldMarkdown：旧数据里转义过的网址", () => {
  it("https\\: 与网址里的 \\& 还原后渲染成链接", () => {
    const container = mount("来源 https\\://a.com/x?t=1\\&v=2 结束");
    const link = container.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://a.com/x?t=1&v=2");
    expect(link.textContent).toBe("https://a.com/x?t=1&v=2");
  });

  it("行内代码与代码块里的原样保留", () => {
    const container = mount("写 `https\\://a.com` 就行\n\n```\nhttps\\://b.com\n```");
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("p code")!.textContent).toBe("https\\://a.com");
    expect(container.querySelector("pre code")!.textContent).toContain("https\\://b.com");
  });
});

describe("renderTaskfoldMarkdown：有界缓存与模式隔离", () => {
  it("documentImages: true 与 false 对同一文本严格隔离，重复调用命中缓存且保留净化", () => {
    const parseSpy = vi.spyOn(marked, "parse");
    const docMarkdown = "![doc](images/cache-isolation-a.png)";
    const docTrue1 = mount(docMarkdown, undefined, { documentImages: true });
    expect(docTrue1.querySelector("img")?.getAttribute("data-tf-ref")).toBe("images/cache-isolation-a.png");

    const docFalse = mount(docMarkdown, undefined, { documentImages: false });
    expect(docFalse.querySelector("img")).toBeNull();

    const docTrue2 = mount(docMarkdown, undefined, { documentImages: true });
    expect(docTrue2.querySelector("img")?.getAttribute("data-tf-ref")).toBe("images/cache-isolation-a.png");
    expect(parseSpy).toHaveBeenCalledTimes(2);

    const reverseMarkdown = "![doc2](images/cache-isolation-b.png)";
    expect(mount(reverseMarkdown, undefined, { documentImages: false }).querySelector("img")).toBeNull();
    expect(
      mount(reverseMarkdown, undefined, { documentImages: true })
        .querySelector("img")
        ?.getAttribute("data-tf-ref"),
    ).toBe("images/cache-isolation-b.png");
    expect(parseSpy).toHaveBeenCalledTimes(4);

    const xssMarkdown = "<script>alert(1)</script>\n\n**缓存安全内容**";
    const xss1 = mount(xssMarkdown);
    const xss2 = mount(xssMarkdown);
    expect(xss1.querySelector("script")).toBeNull();
    expect(xss2.querySelector("script")).toBeNull();
    expect(xss2.querySelector("strong")?.textContent).toBe("缓存安全内容");
    expect(parseSpy).toHaveBeenCalledTimes(5);
  });

  it("超过 128 条不同输入时按有界容量淘汰，不无限增长且输出正确", () => {
    const parseSpy = vi.spyOn(marked, "parse");
    const prefix = "cache-eviction-entry";
    const first = `**${prefix}-0**`;

    expect(mount(first).querySelector("strong")?.textContent).toBe(`${prefix}-0`);
    expect(mount(first).querySelector("strong")?.textContent).toBe(`${prefix}-0`);
    expect(parseSpy).toHaveBeenCalledTimes(1);

    for (let i = 1; i <= 128; i += 1) {
      const rendered = mount(`**${prefix}-${i}**`);
      expect(rendered.querySelector("strong")?.textContent).toBe(`${prefix}-${i}`);
    }
    expect(parseSpy).toHaveBeenCalledTimes(129);

    expect(mount(`**${prefix}-128**`).querySelector("strong")?.textContent).toBe(`${prefix}-128`);
    expect(parseSpy).toHaveBeenCalledTimes(129);

    expect(mount(first).querySelector("strong")?.textContent).toBe(`${prefix}-0`);
    expect(parseSpy).toHaveBeenCalledTimes(130);
  });
});
