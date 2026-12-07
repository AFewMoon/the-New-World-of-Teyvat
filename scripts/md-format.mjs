/**
 * Markdown 业务规则格式化脚本。
 *
 * 处理顺序固定为「业务规则 → Prettier」：
 * 1. 数学区（$...$ / $$...$$）内剥离链接语法；
 * 2. 列表块规范化（前后空行、项间空行、结尾标点）；
 * 3. 逐行规则：引号、括号、加粗标记空格、数字区间、标题序号、`---` 分隔线、文章一级标题、空行压缩；
 * 4. 调用 Prettier（含 prettier-plugin-lint-md）统一通用排版。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as prettier from 'prettier';
import lintMdModule from 'prettier-plugin-lint-md';

const lintMd = lintMdModule.default ?? lintMdModule;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARTICLE_TOP_DIRS = new Set([
    '蒙德',
    '璃月',
    '稻妻',
    '须弥',
    '枫丹',
    '纳塔',
    '挪德卡莱',
    '至冬',
    '国际',
]);

const LIST_MARKER_RE = /^(\s*)([-*+]|\d+[.、)])\s+\S/;

// --- 占位符保护 ---------------------------------------------------------

function protectInlineCode(line) {
    const parts = [];
    const result = line.replace(/`([^`]+)`/g, (match, code) => {
        const token = `\u0000${parts.length}\u0001`;
        parts.push(code);
        return token;
    });
    return { text: result, parts };
}

function restoreInlineCode(text, parts) {
    let result = text;
    parts.forEach((code, i) => {
        result = result.split(`\u0000${i}\u0001`).join(`\`${code}\``);
    });
    return result;
}

function protectUrls(line) {
    const parts = [];
    const result = line.replace(
        /!?\[(?:[^\[\]]|\[[^\[\]]*\])*\]\([^)]+\)/g,
        (match) => {
            const token = `\u0000\u0001${parts.length}\u0000\u0001`;
            parts.push(match);
            return token;
        },
    );
    return { text: result, parts };
}

function restoreUrls(text, parts) {
    let result = text;
    parts.forEach((url, i) => {
        result = result.split(`\u0000\u0001${i}\u0000\u0001`).join(url);
    });
    return result;
}

// --- 字符判断 -----------------------------------------------------------

function hasCjk(text) {
    return /[\u4e00-\u9fff]/.test(text);
}

function hasCjkOrUrlCjk(content, urlParts) {
    if (hasCjk(content)) return true;
    return urlParts.some((part, i) => {
        const token = `\u0000\u0001${i}\u0000\u0001`;
        return content.includes(token) && hasCjk(part);
    });
}

// --- 规则 0e：括号中英匹配 ---------------------------------------------

function fixParentheses(text, urlParts) {
    let result = text.replace(/（([^）]*)）/g, (match, content) =>
        hasCjkOrUrlCjk(content, urlParts) ? match : `(${content})`,
    );
    result = result.replace(/\(([^)]*)\)/g, (match, content) =>
        hasCjk(content) ? `（${content}）` : match,
    );
    return result;
}

// --- 规则 0f：加粗标记空格 ---------------------------------------------
// ** 是渲染后不可见的语法标记：全角字符侧不留半角空格，半角字符侧保留词间距。

const FULLWIDTH_CHAR_RE =
    /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef\u2014\u2026\u2018\u2019\u201c\u201d]/;
const FULLWIDTH_PUNCT_RE = /[。，、；：！？…—「」『』（）《》〈〉【】〔〕]/;

function isFullWidthChar(ch) {
    return Boolean(ch) && FULLWIDTH_CHAR_RE.test(ch);
}

function fixBoldSpacing(text, skip) {
    if (skip) return text;
    // 1. 标记内侧紧邻空格（按最近的成对标记处理，避免跨粗体误伤）
    text = text.replace(/\*\*([^*\n]+)\*\*/g, (match, inner) => {
        const content = inner.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
        return `**${content}**`;
    });
    // 2. 闭合标记后的空格
    text = text.replace(
        /(\*\*)[ \t]+(?=[^\s|*])/g,
        (match, stars, offset, whole) => {
            const left = whole[offset - 1];
            const right = whole[offset + match.length];
            if (!left || /\s/.test(left) || left === '|' || left === '*') return match;
            if (!isFullWidthChar(left)) return match;
            return isFullWidthChar(right) || FULLWIDTH_PUNCT_RE.test(left) ? stars : match;
        },
    );
    // 3. 开标记前的空格
    text = text.replace(
        /([^\s|])[ \t]+(\*\*)(?=[^\s*])/g,
        (match, left, stars, offset, whole) => {
            const right = whole[offset + match.length];
            if (!isFullWidthChar(left) || !isFullWidthChar(right)) return match;
            return left + stars;
        },
    );
    return text;
}

// --- 规则 2：数字区间 - → ~ --------------------------------------------

function fixNumberDash(text) {
    const axles = [];
    let result = text.replace(/\d(?:\s*-\s*\d){2,}/g, (match) => {
        const token = `\u0000A${axles.length}\u0001`;
        axles.push(match);
        return token;
    });
    result = result.replace(/(\d)\s*-\s*(\d)/g, '$1~$2');
    axles.forEach((value, i) => {
        result = result.split(`\u0000A${i}\u0001`).join(value);
    });
    return result;
}

// --- 规则 8：删除标题序号 ----------------------------------------------

function removeHeadingNumber(text) {
    const match = text.match(/^(\s*#{1,6}\s*)(.+)$/);
    if (!match) return text;
    const prefix = match[1];
    let rest = text.slice(prefix.length);
    rest = rest.replace(/^[一二三四五六七八九十百千]+[、，]\s*/, '');
    rest = rest.replace(/^\d+(?:\.\d+)+\s+/, '');
    rest = rest.replace(/^\d+[、．，]\s*/, '');
    return prefix + rest;
}

// --- 单行处理 -----------------------------------------------------------

function processLine(rawLine) {
    let line = rawLine.replace(/\t/g, '    ');
    const isTableRow = line.trimStart().startsWith('|');
    const code = protectInlineCode(line);
    const urls = protectUrls(code.text);

    let text = urls.text;
    text = text.replace(/"([^"]+)"/g, '「$1」');
    text = text.replace(/'([^']+)'/g, '『$1』');
    text = text.replace(/\u201c([^\u201d]+)\u201d/g, '「$1」');
    text = text.replace(/\u2018([^\u2019]+)\u2019/g, '『$1』');
    text = fixParentheses(text, urls.parts);
    text = fixNumberDash(text);

    text = restoreUrls(text, urls.parts);
    text = fixBoldSpacing(text, isTableRow);
    text = restoreInlineCode(text, code.parts);
    return removeHeadingNumber(text);
}

// --- 规则 13：数学区剥离链接 -------------------------------------------

function stripLinksInMathSpan(span) {
    let result = span.replace(/!\[([^\[\]]*)\]\([^)]*\)/g, '$1');
    result = result.replace(/(?<!!)\[([^\[\]]*)\]\([^)]*\)/g, '$1');
    return result;
}

function fixLinksInMath(text) {
    const spans = [];
    for (const match of text.matchAll(/\$\$[\s\S]*?\$\$/g)) {
        spans.push([match.index, match.index + match[0].length]);
    }
    for (const match of text.matchAll(/\$[^\n$]+\$/g)) {
        const start = match.index;
        if (!spans.some(([s, e]) => s <= start && start < e)) {
            spans.push([start, start + match[0].length]);
        }
    }
    spans.sort((a, b) => a[0] - b[0]);

    let result = '';
    let pos = 0;
    for (const [start, end] of spans) {
        result += text.slice(pos, start);
        result += stripLinksInMathSpan(text.slice(start, end));
        pos = end;
    }
    result += text.slice(pos);
    return result;
}

// --- 规则 12：列表块 ----------------------------------------------------

function fixItemEnd(item, isLast) {
    if (item.endsWith('：') || item.endsWith('？') || item.endsWith('！')) {
        return item;
    }
    if (isLast) {
        if (item.endsWith('；')) return item.slice(0, -1) + '。';
        if (item.endsWith('。')) return item;
        return item.replace(/[，、]+$/, '') + '。';
    }
    if (item.endsWith('；') || item.endsWith('。')) return item;
    return item.replace(/[，、]+$/, '') + '；';
}

function fixListBlocks(lines) {
    const out = [];
    let changed = false;
    const total = lines.length;
    let index = 0;
    let inCode = false;

    while (index < total) {
        const line = lines[index];
        const stripped = line.trim();

        if (stripped.startsWith('```')) {
            inCode = !inCode;
            out.push(line);
            index += 1;
            continue;
        }
        if (inCode || !stripped || stripped.startsWith('>') || stripped.startsWith('|')) {
            out.push(line);
            index += 1;
            continue;
        }

        const marker = line.match(LIST_MARKER_RE);
        if (!marker) {
            out.push(line);
            index += 1;
            continue;
        }

        const indent = marker[1].length;
        const items = [];
        let pendingBlank = false;
        let cursor = index;

        while (cursor < total) {
            const current = lines[cursor];
            const s = current.trim();
            if (!s) {
                pendingBlank = true;
                cursor += 1;
                continue;
            }
            if (s.startsWith('```') || s.startsWith('>') || s.startsWith('|')) {
                break;
            }
            const itemMarker = current.match(LIST_MARKER_RE);
            if (itemMarker && itemMarker[1].length === indent) {
                items.push(cursor);
                if (pendingBlank) {
                    changed = true;
                    pendingBlank = false;
                }
                cursor += 1;
                continue;
            }
            break;
        }

        if (items.length === 0) {
            out.push(line);
            index += 1;
            continue;
        }

        const before = index - 1;
        if (before >= 0) {
            const prev = lines[before];
            const prevText = prev.trim();
            if (
                prevText &&
                !prevText.startsWith('>') &&
                !prevText.startsWith('|') &&
                !LIST_MARKER_RE.test(prev) &&
                !/^\s+\S/.test(prev)
            ) {
                out.push('');
                changed = true;
            }
        }

        items.forEach((itemIndex, itemPosition) => {
            const original = lines[itemIndex];
            const fixed = fixItemEnd(original.replace(/\s+$/, ''), itemPosition === items.length - 1);
            if (fixed !== original) changed = true;
            out.push(fixed);
        });

        const after = items[items.length - 1] + 1;
        if (after < total) {
            const next = lines[after];
            const nextText = next.trim();
            if (
                nextText &&
                !nextText.startsWith('>') &&
                !nextText.startsWith('|') &&
                !LIST_MARKER_RE.test(next) &&
                !/^\s+\S/.test(next)
            ) {
                out.push('');
                changed = true;
            }
        }

        index = items[items.length - 1] + 1;
    }

    return { lines: out, changed };
}

// --- 逐行过滤：---、H1、空行压缩 ---------------------------------------

function filterLines(lines, isArticle) {
    const out = [];
    let inCode = false;
    let prevBlank = false;
    let removedH1 = false;

    for (const line of lines) {
        const stripped = line.trim();

        if (stripped.startsWith('```')) {
            inCode = !inCode;
            out.push(line);
            prevBlank = false;
            continue;
        }
        if (inCode) {
            out.push(line);
            prevBlank = false;
            continue;
        }

        const processed = processLine(line);

        if (processed.trim() === '---') {
            continue;
        }

        if (isArticle && processed.trim().startsWith('# ')) {
            removedH1 = true;
            if (!prevBlank) {
                out.push('');
                prevBlank = true;
            }
            continue;
        }

        if (!processed.trim()) {
            if (prevBlank) continue;
            prevBlank = true;
        } else {
            prevBlank = false;
        }
        out.push(processed);
    }

    let result = out.join('\n');
    if (removedH1) result = result.replace(/^\n+/, '');
    return result;
}

// --- 文档级处理 ---------------------------------------------------------

function isArticleFile(absolutePath) {
    const relative = path.relative(ROOT, absolutePath).split(path.sep);
    return ARTICLE_TOP_DIRS.has(relative[0]);
}

function applyBusinessRules(text, absolutePath) {
    let result = fixLinksInMath(text);
    const listResult = fixListBlocks(result.split('\n'));
    result = listResult.lines.join('\n');
    return filterLines(result.split('\n'), isArticleFile(absolutePath));
}

// --- 文件遍历 -----------------------------------------------------------

function loadIgnoreDirs() {
    const ignoreFile = path.join(ROOT, '.prettierignore');
    const dirs = ['.git'];
    if (!fs.existsSync(ignoreFile)) return dirs;
    for (const line of fs.readFileSync(ignoreFile, 'utf8').split(/\r?\n/)) {
        const entry = line.trim();
        if (!entry || entry.startsWith('#') || !entry.endsWith('/')) continue;
        dirs.push(entry.replace(/\/+$/, ''));
    }
    return dirs;
}

function isIgnored(relativePath, ignoreDirs) {
    return ignoreDirs.some(
        (dir) => relativePath === dir || relativePath.startsWith(`${dir}/`),
    );
}

async function collectMarkdownFiles(ignoreDirs) {
    const files = [];

    async function walk(dir) {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
            const absolute = path.join(dir, entry.name);
            const relative = path.relative(ROOT, absolute).split(path.sep).join('/');
            if (entry.isDirectory()) {
                if (isIgnored(relative, ignoreDirs)) continue;
                await walk(absolute);
            } else if (entry.isFile() && entry.name.endsWith('.md')) {
                if (isIgnored(relative, ignoreDirs)) continue;
                files.push(absolute);
            }
        }
    }

    await walk(ROOT);
    return files.sort();
}

// --- 主流程 -------------------------------------------------------------

function parseArgs(argv) {
    const check = argv.includes('--check');
    const write = argv.includes('--write') || !check;
    const files = argv.filter((arg) => !arg.startsWith('--'));
    return { check, write, files };
}

async function readMarkdown(absolutePath) {
    const raw = fs.readFileSync(absolutePath, 'utf8');
    return raw.startsWith('\ufeff') ? raw.slice(1) : raw;
}

async function formatFile(absolutePath, configCache) {
    const original = await readMarkdown(absolutePath);
    const withRules = applyBusinessRules(original, absolutePath);

    const dir = path.dirname(absolutePath);
    if (!configCache.has(dir)) {
        configCache.set(dir, (await prettier.resolveConfig(absolutePath)) ?? {});
    }
    const config = configCache.get(dir);

    const formatted = await prettier.format(withRules, {
        ...config,
        filepath: absolutePath,
        plugins: [lintMd],
    });

    return { original, formatted };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const ignoreDirs = loadIgnoreDirs();

    let files;
    if (args.files.length > 0) {
        files = args.files
            .map((file) => path.resolve(ROOT, file))
            .filter((file) => fs.existsSync(file) && file.endsWith('.md'))
            .filter((file) => !isIgnored(path.relative(ROOT, file).split(path.sep).join('/'), ignoreDirs));
    } else {
        files = await collectMarkdownFiles(ignoreDirs);
    }

    if (files.length === 0) {
        console.log('未找到任何 .md 文件，退出。');
        return;
    }

    console.log(`\n找到 ${files.length} 个 .md 文件`);

    const configCache = new Map();
    const needsFix = [];
    let fixedCount = 0;
    const startTime = process.hrtime.bigint();

    for (const file of files) {
        const { original, formatted } = await formatFile(file, configCache);
        const relative = path.relative(ROOT, file).split(path.sep).join('/');

        if (formatted === original) continue;

        if (args.check) {
            needsFix.push(relative);
        } else {
            fs.writeFileSync(file, formatted, 'utf8');
            fixedCount += 1;
            console.log(`  [FIXED] ${relative}`);
        }
    }

    const elapsed = Number(process.hrtime.bigint() - startTime) / 1e9;

    if (args.check) {
        if (needsFix.length > 0) {
            console.log(`\n以下 ${needsFix.length} 个文件需要修复：`);
            needsFix.forEach((file) => console.log(`  ${file}`));
            process.exitCode = 1;
        } else {
            console.log('所有文件格式正确。');
        }
        return;
    }

    console.log(`\n完成：共处理 ${files.length} 个文件，其中 ${fixedCount} 个有修改。`);
    console.log(`总耗时      : ${elapsed.toFixed(3)} 秒`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
