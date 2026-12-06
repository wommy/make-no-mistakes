// Safe, dependency-free Markdown-to-HTML renderer for `## Status` and
// `## Completion log` panels. Supports general Markdown (paragraphs, nested
// sub-headings, emphasis, strikethrough, inline & fenced code, lists,
// blockquotes, GFM tables, safe links, horizontal rules) while strictly
// escaping all raw HTML and rejecting unsafe URL schemes and headings above
// the section's allowed minimum level.

pub fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Permits http(s), mailto, fragment (#), or relative paths without a scheme.
/// Rejects javascript:, data:, vbscript:, and control/whitespace-obfuscated URLs.
pub fn sanitize_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.bytes().any(|b| b <= 0x1f || b == 0x7f) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")
    {
        return Some(trimmed.to_string());
    }
    if trimmed.starts_with('/')
        || trimmed.starts_with("./")
        || trimmed.starts_with("../")
        || trimmed.starts_with('#')
    {
        return Some(trimmed.to_string());
    }
    let head = match trimmed.find(['/', '?', '#']) {
        Some(idx) => &trimmed[..idx],
        None => trimmed,
    };
    if !head.contains(':') {
        return Some(trimmed.to_string());
    }
    None
}

pub fn split_unescaped_pipes(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'|' {
            let escaped = i > 0 && bytes[i - 1] == b'\\';
            if !escaped {
                out.push(std::mem::take(&mut cur));
                i += 1;
                continue;
            }
        }
        let ch = line[i..].chars().next().unwrap();
        cur.push(ch);
        i += ch.len_utf8();
    }
    out.push(cur);
    out
}

fn split_table_row(line: &str) -> Vec<String> {
    let mut s = line.trim();
    if let Some(rest) = s.strip_prefix('|') {
        s = rest;
    }
    if s.ends_with('|') && !s.ends_with("\\|") {
        s = &s[..s.len() - 1];
    }
    split_unescaped_pipes(s)
        .into_iter()
        .map(|c| c.trim().replace("\\|", "|"))
        .collect()
}

fn parse_table_separator(line: &str) -> Option<Vec<&'static str>> {
    let trimmed = line.trim();
    if !trimmed.contains('|') && !is_sep_cell(trimmed) {
        return None;
    }
    let cells = split_table_row(trimmed);
    if cells.is_empty() {
        return None;
    }
    let mut aligns = Vec::with_capacity(cells.len());
    for c in &cells {
        if !is_sep_cell(c) {
            return None;
        }
        let left = c.starts_with(':');
        let right = c.ends_with(':');
        if left && right {
            aligns.push("center");
        } else if right {
            aligns.push("right");
        } else if left {
            aligns.push("left");
        } else {
            aligns.push("");
        }
    }
    Some(aligns)
}

fn is_sep_cell(s: &str) -> bool {
    let s = s.strip_prefix(':').unwrap_or(s);
    let s = s.strip_suffix(':').unwrap_or(s);
    s.len() >= 3 && s.bytes().all(|b| b == b'-')
}

fn is_escapable_punct(ch: char) -> bool {
    matches!(
        ch,
        '\\' | '`'
            | '*'
            | '_'
            | '{'
            | '}'
            | '['
            | ']'
            | '('
            | ')'
            | '#'
            | '+'
            | '-'
            | '.'
            | '!'
            | '|'
            | '~'
    )
}

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn replace_delim(
    text: &str,
    delim: &str,
    open_tag: &str,
    close_tag: &str,
    word_bounded: bool,
) -> String {
    let mut out = String::with_capacity(text.len());
    let dlen = delim.len();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if text[i..].starts_with(delim) {
            let left_ok = !word_bounded || i == 0 || !is_word_byte(bytes[i - 1]);
            if left_ok {
                let content_start = i + dlen;
                let mut search = content_start;
                let mut found_end = None;
                while search < bytes.len() {
                    if let Some(rel) = text[search..].find(delim) {
                        let end = search + rel;
                        let inner = &text[content_start..end];
                        let after = end + dlen;
                        let right_ok =
                            !word_bounded || after >= bytes.len() || !is_word_byte(bytes[after]);
                        let no_newline = !(delim.len() == 1 && inner.contains('\n'));
                        if !inner.is_empty() && right_ok && no_newline && !inner.starts_with(delim)
                        {
                            found_end = Some(end);
                            break;
                        }
                        search = end + 1;
                    } else {
                        break;
                    }
                }
                if let Some(end) = found_end {
                    out.push_str(open_tag);
                    out.push_str(&text[content_start..end]);
                    out.push_str(close_tag);
                    i = end + dlen;
                    continue;
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn format_emphasis(text: &str) -> String {
    let s = replace_delim(text, "~~", "<del>", "</del>", false);
    let s = replace_delim(&s, "***", "<strong><em>", "</em></strong>", false);
    let s = replace_delim(&s, "**", "<strong>", "</strong>", false);
    let s = replace_delim(&s, "__", "<strong>", "</strong>", true);
    let s = replace_delim(&s, "*", "<em>", "</em>", false);
    replace_delim(&s, "_", "<em>", "</em>", true)
}

fn restore_placeholders(mut text: String, tag: char, values: &[String]) -> String {
    let prefix = format!("\u{0000}{tag}");
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(pos) = rest.find(&prefix) {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + prefix.len()..];
        if let Some(end) = after.find('\u{0000}') {
            if let Ok(idx) = after[..end].parse::<usize>() {
                if let Some(val) = values.get(idx) {
                    out.push_str(val);
                    rest = &after[end + 1..];
                    continue;
                }
            }
        }
        out.push_str(&prefix);
        rest = after;
    }
    out.push_str(rest);
    text.clear();
    out
}

fn strip_optional_title(dest: &str) -> &str {
    // Strip trailing ` &quot;...&quot;` title attribute if present.
    if let Some(without_end) = dest.strip_suffix("&quot;") {
        if let Some(start) = without_end.rfind("&quot;") {
            let prefix = &without_end[..start];
            if prefix.ends_with(|c: char| c.is_ascii_whitespace()) {
                return prefix.trim_end();
            }
        }
    }
    dest
}

fn format_text_segment(raw: &str) -> String {
    // Handle markdown backslash escapes before HTML escaping via null-byte placeholders.
    let mut escaped_chars: Vec<String> = Vec::new();
    let mut escaped_text = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            if let Some(&next_ch) = chars.peek() {
                if is_escapable_punct(next_ch) {
                    chars.next();
                    let idx = escaped_chars.len();
                    escaped_chars.push(escape_html(&next_ch.to_string()));
                    escaped_text.push_str(&format!("\u{0000}E{idx}\u{0000}"));
                    continue;
                }
            }
        }
        escaped_text.push(ch);
    }

    let text = escape_html(&escaped_text);

    // Links: [label](url) with balanced-parenthesis URL support.
    let mut links: Vec<String> = Vec::new();
    let mut rebuilt = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut pos = 0;
    while pos < bytes.len() {
        if bytes[pos] == b'[' {
            if let Some(rel_close) = text[pos + 1..].find(']') {
                let close_bracket = pos + 1 + rel_close;
                if close_bracket > pos + 1 && bytes.get(close_bracket + 1) == Some(&b'(') {
                    let mut j = close_bracket + 2;
                    let mut depth = 1usize;
                    while j < bytes.len() && depth > 0 {
                        match bytes[j] {
                            b'(' => depth += 1,
                            b')' => depth -= 1,
                            _ => {}
                        }
                        if depth > 0 {
                            j += 1;
                        }
                    }
                    if depth == 0 {
                        let label = &text[pos + 1..close_bracket];
                        let dest = text[close_bracket + 2..j].trim();
                        let url_part = strip_optional_title(dest);
                        let raw_url = url_part
                            .replace("&amp;", "&")
                            .replace("&lt;", "<")
                            .replace("&gt;", ">")
                            .replace("&quot;", "\"")
                            .replace("&#39;", "'");
                        let rendered_label = format_emphasis(label);
                        let idx = links.len();
                        if let Some(safe) = sanitize_url(&raw_url) {
                            let lower = safe.to_ascii_lowercase();
                            let external =
                                lower.starts_with("http://") || lower.starts_with("https://");
                            let attrs = if external {
                                " target=\"_blank\" rel=\"noopener noreferrer\""
                            } else {
                                ""
                            };
                            links.push(format!(
                                "<a href=\"{}\"{attrs}>{rendered_label}</a>",
                                escape_html(&safe)
                            ));
                        } else {
                            links.push(rendered_label);
                        }
                        rebuilt.push_str(&format!("\u{0000}L{idx}\u{0000}"));
                        pos = j + 1;
                        continue;
                    }
                }
            }
        }
        let ch = text[pos..].chars().next().unwrap();
        rebuilt.push(ch);
        pos += ch.len_utf8();
    }

    let text = format_emphasis(&rebuilt);
    let text = restore_placeholders(text, 'L', &links);
    restore_placeholders(text, 'E', &escaped_chars)
}

pub fn render_inline(raw: &str) -> String {
    let mut codes: Vec<String> = Vec::new();
    let mut tokenized = String::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let mut i = 0;
    let mut plain_start = 0;

    while i < bytes.len() {
        if bytes[i] == b'`' {
            let mut tick_len = 1;
            while i + tick_len < bytes.len() && bytes[i + tick_len] == b'`' {
                tick_len += 1;
            }
            let fence = "`".repeat(tick_len);
            if let Some(rel) = raw[i + tick_len..].find(&fence) {
                let close = i + tick_len + rel;
                if i > plain_start {
                    tokenized.push_str(&raw[plain_start..i]);
                }
                let mut code = &raw[i + tick_len..close];
                if code.len() >= 2
                    && code.starts_with(' ')
                    && code.ends_with(' ')
                    && !code.trim().is_empty()
                {
                    code = &code[1..code.len() - 1];
                }
                let idx = codes.len();
                codes.push(format!("<code>{}</code>", escape_html(code)));
                tokenized.push_str(&format!("\u{0000}C{idx}\u{0000}"));
                i = close + tick_len;
                plain_start = i;
                continue;
            }
            i += tick_len;
            continue;
        }
        i += 1;
    }
    if plain_start < bytes.len() {
        tokenized.push_str(&raw[plain_start..]);
    }
    restore_placeholders(format_text_segment(&tokenized), 'C', &codes)
}

pub(crate) fn match_fence_open(line: &str) -> Option<(char, usize, &str)> {
    let trimmed = line.trim_start();
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let len = trimmed.bytes().take_while(|&b| b == first as u8).count();
    if len < 3 {
        return None;
    }
    Some((first, len, &trimmed[len..]))
}

pub(crate) fn match_fence_close(line: &str, fence_char: char, fence_len: usize) -> bool {
    let trimmed = line.trim();
    trimmed.len() >= fence_len && trimmed.bytes().all(|b| b == fence_char as u8)
}

fn match_allowed_heading(line: &str, min_heading_level: usize) -> Option<(usize, String)> {
    let hashes = line.bytes().take_while(|&b| b == b'#').count();
    if hashes < min_heading_level || hashes > 6 {
        return None;
    }
    let rest = line.get(hashes..)?;
    if !rest.starts_with(|c: char| c.is_ascii_whitespace()) {
        return None;
    }
    let mut text = rest.trim();
    // Strip optional trailing `#`s preceded by whitespace (or all `#`s at end).
    let stripped = text.trim_end_matches('#').trim_end();
    if !stripped.is_empty()
        && stripped.len() < text.len()
        && text[stripped.len()..].starts_with(|c: char| c.is_ascii_whitespace() || c == '#')
    {
        text = stripped;
    }
    if text.is_empty() {
        return None;
    }
    Some((hashes, text.to_string()))
}

fn is_hr_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return false;
    }
    let marker = match trimmed.bytes().next() {
        Some(b @ (b'-' | b'*' | b'_')) => b,
        _ => return false,
    };
    let mut count = 0usize;
    for b in trimmed.bytes() {
        if b == marker {
            count += 1;
        } else if !b.is_ascii_whitespace() {
            return false;
        }
    }
    count >= 3
}

fn match_ul_item(line: &str) -> Option<(usize, &str)> {
    let indent = line
        .bytes()
        .take_while(|&b| b == b' ' || b == b'\t')
        .count();
    let rest = &line[indent..];
    let first = rest.as_bytes().first().copied()?;
    if !matches!(first, b'-' | b'*' | b'+') {
        return None;
    }
    let after = &rest[1..];
    let ws = after
        .bytes()
        .take_while(|&b| b == b' ' || b == b'\t')
        .count();
    if ws == 0 {
        return None;
    }
    Some((indent, &after[ws..]))
}

fn match_ol_item(line: &str) -> Option<(usize, &str)> {
    let indent = line
        .bytes()
        .take_while(|&b| b == b' ' || b == b'\t')
        .count();
    let rest = &line[indent..];
    let digits = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digits == 0 {
        return None;
    }
    let after_digits = &rest[digits..];
    let sep = after_digits.as_bytes().first().copied()?;
    if sep != b'.' && sep != b')' {
        return None;
    }
    let after = &after_digits[1..];
    let ws = after
        .bytes()
        .take_while(|&b| b == b' ' || b == b'\t')
        .count();
    if ws == 0 {
        return None;
    }
    Some((indent, &after[ws..]))
}

fn is_block_start(lines: &[&str], idx: usize, min_heading_level: usize) -> bool {
    let line = lines[idx];
    if line.trim().is_empty() {
        return true;
    }
    if match_fence_open(line).is_some() {
        return true;
    }
    if match_allowed_heading(line, min_heading_level).is_some() {
        return true;
    }
    if is_hr_line(line) {
        return true;
    }
    if line.trim_start().starts_with('>') {
        return true;
    }
    if match_ul_item(line).is_some() || match_ol_item(line).is_some() {
        return true;
    }
    if idx + 1 < lines.len()
        && line.contains('|')
        && parse_table_separator(lines[idx + 1]).is_some()
    {
        return true;
    }
    false
}

fn render_list(lines: &[&str], start: usize, base_indent: usize, ordered: bool) -> (String, usize) {
    let tag = if ordered { "ol" } else { "ul" };
    let mut items = Vec::new();
    let mut i = start;
    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            let mut j = i + 1;
            while j < lines.len() && lines[j].trim().is_empty() {
                j += 1;
            }
            if j >= lines.len() {
                break;
            }
            let next_m = if ordered {
                match_ol_item(lines[j])
            } else {
                match_ul_item(lines[j])
            };
            match next_m {
                Some((ind, _)) if ind == base_indent => {
                    i = j;
                    continue;
                }
                _ => break,
            }
        }
        let m = if ordered {
            match_ol_item(lines[i])
        } else {
            match_ul_item(lines[i])
        };
        let Some((ind, content)) = m else { break };
        if ind != base_indent {
            break;
        }

        let mut item_lines = vec![content.to_string()];
        i += 1;
        let mut nested_html = String::new();
        while i < lines.len() {
            let cur = lines[i];
            if cur.trim().is_empty() {
                break;
            }
            if let Some((ul_ind, _)) = match_ul_item(cur) {
                if ul_ind > base_indent {
                    let (sub_html, next) = render_list(lines, i, ul_ind, false);
                    nested_html.push_str(&sub_html);
                    i = next;
                    continue;
                }
                break;
            }
            if let Some((ol_ind, _)) = match_ol_item(cur) {
                if ol_ind > base_indent {
                    let (sub_html, next) = render_list(lines, i, ol_ind, true);
                    nested_html.push_str(&sub_html);
                    i = next;
                    continue;
                }
                break;
            }
            let ws = cur.bytes().take_while(|&b| b == b' ' || b == b'\t').count();
            if ws >= 2 {
                item_lines.push(cur.trim().to_string());
                i += 1;
                continue;
            }
            break;
        }
        items.push(format!(
            "<li>{}{nested_html}</li>",
            render_inline(&item_lines.join(" "))
        ));
    }
    (format!("<{tag}>{}</{tag}>", items.join("")), i)
}

pub fn render_markdown(markdown: &str, min_heading_level: usize) -> String {
    let normalized = markdown.replace("\r\n", "\n");
    let trimmed = normalized.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lines: Vec<&str> = trimmed.split('\n').collect();
    let mut blocks: Vec<String> = Vec::new();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            i += 1;
            continue;
        }

        if let Some((fence_char, fence_len, info)) = match_fence_open(line) {
            let lang_raw = info.split_whitespace().next().unwrap_or("");
            let lang_safe = if !lang_raw.is_empty()
                && lang_raw
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'+' | b'-'))
            {
                lang_raw
            } else {
                ""
            };
            let mut code_lines = Vec::new();
            i += 1;
            while i < lines.len() {
                if match_fence_close(lines[i], fence_char, fence_len) {
                    i += 1;
                    break;
                }
                code_lines.push(lines[i]);
                i += 1;
            }
            let cls = if lang_safe.is_empty() {
                String::new()
            } else {
                format!(" class=\"lang-{lang_safe}\"")
            };
            blocks.push(format!(
                "<pre><code{cls}>{}</code></pre>",
                escape_html(&code_lines.join("\n"))
            ));
            continue;
        }

        if let Some((level, text)) = match_allowed_heading(line, min_heading_level) {
            blocks.push(format!("<h{level}>{}</h{level}>", render_inline(&text)));
            i += 1;
            continue;
        }

        if is_hr_line(line) {
            blocks.push("<hr>".to_string());
            i += 1;
            continue;
        }

        if line.trim_start().starts_with('>') {
            let mut quote_lines = Vec::new();
            while i < lines.len() && lines[i].trim_start().starts_with('>') {
                let s = lines[i].trim_start();
                let s = s.strip_prefix('>').unwrap_or(s);
                let s = s.strip_prefix(' ').unwrap_or(s);
                quote_lines.push(s);
                i += 1;
            }
            blocks.push(format!(
                "<blockquote>{}</blockquote>",
                render_markdown(&quote_lines.join("\n"), min_heading_level)
            ));
            continue;
        }

        if i + 1 < lines.len() && line.contains('|') {
            if let Some(aligns) = parse_table_separator(lines[i + 1]) {
                let headers = split_table_row(line);
                let cols = headers.len().max(aligns.len());
                let align_attr = |c: usize| -> String {
                    match aligns.get(c).copied().unwrap_or("") {
                        "" => String::new(),
                        a => format!(" style=\"text-align:{a}\""),
                    }
                };
                let mut thead = String::from("<thead><tr>");
                for c in 0..cols {
                    let h = headers.get(c).map(String::as_str).unwrap_or("");
                    thead.push_str(&format!("<th{}>{}</th>", align_attr(c), render_inline(h)));
                }
                thead.push_str("</tr></thead>");

                let mut body_rows = Vec::new();
                i += 2;
                while i < lines.len() && !lines[i].trim().is_empty() && lines[i].contains('|') {
                    let cells = split_table_row(lines[i]);
                    let mut tr = String::from("<tr>");
                    for c in 0..cols {
                        let cell = cells.get(c).map(String::as_str).unwrap_or("");
                        tr.push_str(&format!(
                            "<td{}>{}</td>",
                            align_attr(c),
                            render_inline(cell)
                        ));
                    }
                    tr.push_str("</tr>");
                    body_rows.push(tr);
                    i += 1;
                }
                let tbody = if body_rows.is_empty() {
                    String::new()
                } else {
                    format!("<tbody>{}</tbody>", body_rows.join(""))
                };
                blocks.push(format!("<table>{thead}{tbody}</table>"));
                continue;
            }
        }

        if let Some((indent, _)) = match_ul_item(line) {
            let (html, next) = render_list(&lines, i, indent, false);
            blocks.push(html);
            i = next;
            continue;
        }
        if let Some((indent, _)) = match_ol_item(line) {
            let (html, next) = render_list(&lines, i, indent, true);
            blocks.push(html);
            i = next;
            continue;
        }

        let mut para_lines = vec![line];
        i += 1;
        while i < lines.len() && !is_block_start(&lines, i, min_heading_level) {
            para_lines.push(lines[i]);
            i += 1;
        }
        let mut rendered_para = String::new();
        for (idx, l) in para_lines.iter().enumerate() {
            let not_last = idx + 1 < para_lines.len();
            let hard_break = not_last && (l.ends_with("  ") || l.ends_with('\\'));
            let cleaned = if hard_break {
                l.strip_suffix("  ")
                    .or_else(|| l.strip_suffix('\\'))
                    .unwrap_or(l)
            } else {
                l
            };
            rendered_para.push_str(&render_inline(cleaned.trim()));
            if hard_break {
                rendered_para.push_str("<br>");
            } else if not_last {
                rendered_para.push(' ');
            }
        }
        blocks.push(format!("<p>{rendered_para}</p>"));
    }

    blocks.join("\n")
}

pub fn render_status_markdown(markdown: &str) -> String {
    render_markdown(markdown, 3)
}

pub fn render_completion_markdown(markdown: &str) -> String {
    render_markdown(markdown, 4)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_all_raw_html_characters() {
        assert_eq!(
            escape_html(r#"<script a="1" b='2'>&</script>"#),
            "&lt;script a=&quot;1&quot; b=&#39;2&#39;&gt;&amp;&lt;/script&gt;"
        );
    }

    #[test]
    fn sanitizes_urls_safely() {
        assert_eq!(
            sanitize_url("https://example.com/a?b=1&c=2").as_deref(),
            Some("https://example.com/a?b=1&c=2")
        );
        assert_eq!(
            sanitize_url("http://localhost:4317/").as_deref(),
            Some("http://localhost:4317/")
        );
        assert_eq!(
            sanitize_url("mailto:team@example.com").as_deref(),
            Some("mailto:team@example.com")
        );
        assert_eq!(
            sanitize_url("/docs/plan.md").as_deref(),
            Some("/docs/plan.md")
        );
        assert_eq!(sanitize_url("./status.md").as_deref(), Some("./status.md"));
        assert_eq!(
            sanitize_url("../README.md").as_deref(),
            Some("../README.md")
        );
        assert_eq!(sanitize_url("#section-1").as_deref(), Some("#section-1"));
        assert_eq!(
            sanitize_url("docs/guide.md").as_deref(),
            Some("docs/guide.md")
        );

        assert_eq!(sanitize_url("javascript:alert(1)"), None);
        assert_eq!(sanitize_url("JAVASCRIPT:alert(1)"), None);
        assert_eq!(
            sanitize_url("data:text/html,<script>alert(1)</script>"),
            None
        );
        assert_eq!(sanitize_url("vbscript:msgbox(1)"), None);
        assert_eq!(sanitize_url("java\tscript:alert(1)"), None);
        assert_eq!(sanitize_url(""), None);
    }

    #[test]
    fn renders_inline_markdown_and_preserves_snake_case() {
        assert_eq!(
            render_inline("**bold** *em* ***both*** ~~del~~ `a < b && *raw*` foo_bar_baz _italic_"),
            "<strong>bold</strong> <em>em</em> <strong><em>both</em></strong> <del>del</del> <code>a &lt; b &amp;&amp; *raw*</code> foo_bar_baz <em>italic</em>"
        );
        assert_eq!(
            render_inline("``tick ` inside``"),
            "<code>tick ` inside</code>"
        );
        assert_eq!(render_inline(r"\*literal\*"), "*literal*");
        assert_eq!(
            render_inline("**Layer `R0` sealed (`3/3`):** [`code`](https://example.com)"),
            r#"<strong>Layer <code>R0</code> sealed (<code>3/3</code>):</strong> <a href="https://example.com" target="_blank" rel="noopener noreferrer"><code>code</code></a>"#
        );
        assert_eq!(
            render_inline("[Docs](https://example.com/a_(b)) and [Local](./a.md) and [Bad](javascript:alert(1))"),
            r#"<a href="https://example.com/a_(b)" target="_blank" rel="noopener noreferrer">Docs</a> and <a href="./a.md">Local</a> and Bad"#
        );
    }

    #[test]
    fn renders_status_and_completion_markdown_and_blocks_xss() {
        let md = r#"### Wave Summary

#### Sub-details

First paragraph with **bold** and `inline_code`.

- Item one
  - Nested bullet
- Item two

1. Step one
2. Step two

> Quoted note with *emphasis*
>
> - Quoted list item

```bash
# comment with hash should stay literal
echo "<hi>"
```

| Metric | Value | Note |
| :--- | :---: | ---: |
| Coverage | **98%** | ok \| verified |

---"#;
        let html = render_status_markdown(md);
        assert!(html.contains("<h3>Wave Summary</h3>"));
        assert!(html.contains("<h4>Sub-details</h4>"));
        assert!(html.contains(
            "<p>First paragraph with <strong>bold</strong> and <code>inline_code</code>.</p>"
        ));
        assert!(html.contains(
            "<ul><li>Item one<ul><li>Nested bullet</li></ul></li><li>Item two</li></ul>"
        ));
        assert!(html.contains("<ol><li>Step one</li><li>Step two</li></ol>"));
        assert!(html.contains("<blockquote><p>Quoted note with <em>emphasis</em></p>\n<ul><li>Quoted list item</li></ul></blockquote>"));
        assert!(html.contains("<pre><code class=\"lang-bash\"># comment with hash should stay literal\necho &quot;&lt;hi&gt;&quot;</code></pre>"));
        assert!(html.contains("<table><thead><tr><th style=\"text-align:left\">Metric</th><th style=\"text-align:center\">Value</th><th style=\"text-align:right\">Note</th></tr></thead>"));
        assert!(html.contains("<td style=\"text-align:right\">ok | verified</td>"));
        assert!(html.contains("<hr>"));

        let xss = "# Not H1\n## Not H2\n### Real H3\n\n<script>alert(\"xss\")</script>\n<img src=x onerror=\"alert(1)\">\n[click](javascript:alert(2))";
        let xhtml = render_status_markdown(xss);
        assert!(!xhtml.contains("<h1"));
        assert!(!xhtml.contains("<h2"));
        assert!(xhtml.contains("<h3>Real H3</h3>"));
        assert!(!xhtml.contains("<script>"));
        assert!(!xhtml.contains("<img"));
        assert!(!xhtml.contains("javascript:"));
        assert!(xhtml.contains("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));

        let comp = "# Not H1\n## Not H2\n### Not H3\n#### Real H4\n##### Real H5\n\nPassed **64/64** tests (`8.1x` at 8x) with <script>bad()</script> and [x](javascript:alert(1)).";
        let chtml = render_completion_markdown(comp);
        assert!(!chtml.contains("<h1"));
        assert!(!chtml.contains("<h2"));
        assert!(!chtml.contains("<h3"));
        assert!(chtml.contains("<h4>Real H4</h4>"));
        assert!(chtml.contains("<h5>Real H5</h5>"));
        assert!(chtml.contains("<strong>64/64</strong>"));
        assert!(!chtml.contains("<script>"));
        assert!(!chtml.contains("javascript:"));
    }
}
