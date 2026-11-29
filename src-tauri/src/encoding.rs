//! Text encoding handling for SVG files.
//!
//! SVG files are almost always UTF-8, but some (e.g. from SVG Repo) declare
//! `encoding="iso-8859-1"`. We decode accordingly and write the file back in
//! the same encoding, including a UTF-8 byte order mark if one was present.

use serde::{Deserialize, Serialize};

const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FileEncoding {
    Utf8,
    Utf8Bom,
    Latin1,
}

/// Reads the `encoding` pseudo-attribute of an XML declaration, if any.
fn declared_encoding(bytes: &[u8]) -> Option<String> {
    let head = &bytes[..bytes.len().min(200)];
    // The declaration is ASCII-only, so a lossy view is safe for detection.
    let head = String::from_utf8_lossy(head);
    let decl_end = head.find("?>")?;
    let decl = &head[..decl_end];
    if !decl.trim_start().starts_with("<?xml") {
        return None;
    }
    let after = &decl[decl.find("encoding")? + "encoding".len()..];
    let after = after.trim_start().strip_prefix('=')?.trim_start();
    let quote = after.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let value = &after[1..];
    let end = value.find(quote)?;
    Some(value[..end].to_ascii_lowercase())
}

fn is_latin1_label(label: &str) -> bool {
    matches!(label, "iso-8859-1" | "latin1" | "latin-1" | "l1" | "iso8859-1")
}

pub fn decode(bytes: &[u8]) -> Result<(String, FileEncoding), String> {
    if let Some(rest) = bytes.strip_prefix(UTF8_BOM) {
        let text = String::from_utf8(rest.to_vec())
            .map_err(|_| "Die Datei ist kein gültiges UTF-8.".to_string())?;
        return Ok((text, FileEncoding::Utf8Bom));
    }
    if declared_encoding(bytes).is_some_and(|label| is_latin1_label(&label)) {
        let text = bytes.iter().map(|&b| b as char).collect();
        return Ok((text, FileEncoding::Latin1));
    }
    let text = String::from_utf8(bytes.to_vec())
        .map_err(|_| "Die Datei ist kein gültiges UTF-8.".to_string())?;
    Ok((text, FileEncoding::Utf8))
}

pub fn encode(text: &str, encoding: FileEncoding) -> Result<Vec<u8>, String> {
    match encoding {
        FileEncoding::Utf8 => Ok(text.as_bytes().to_vec()),
        FileEncoding::Utf8Bom => {
            let mut out = UTF8_BOM.to_vec();
            out.extend_from_slice(text.as_bytes());
            Ok(out)
        }
        FileEncoding::Latin1 => text
            .chars()
            .map(|c| {
                u8::try_from(u32::from(c)).map_err(|_| {
                    format!("Das Zeichen „{c}“ kann in ISO-8859-1 nicht gespeichert werden.")
                })
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_utf8_roundtrip() {
        let src = "<svg>ä</svg>".as_bytes();
        let (text, enc) = decode(src).unwrap();
        assert_eq!(enc, FileEncoding::Utf8);
        assert_eq!(encode(&text, enc).unwrap(), src);
    }

    #[test]
    fn bom_is_preserved() {
        let mut src = UTF8_BOM.to_vec();
        src.extend_from_slice(b"<svg/>");
        let (text, enc) = decode(&src).unwrap();
        assert_eq!(text, "<svg/>");
        assert_eq!(enc, FileEncoding::Utf8Bom);
        assert_eq!(encode(&text, enc).unwrap(), src);
    }

    #[test]
    fn latin1_declaration_is_honoured() {
        let mut src = b"<?xml version=\"1.0\" encoding=\"iso-8859-1\"?>\n<svg>".to_vec();
        src.push(0xE4); // 'ä' in ISO-8859-1
        src.extend_from_slice(b"</svg>");
        let (text, enc) = decode(&src).unwrap();
        assert_eq!(enc, FileEncoding::Latin1);
        assert!(text.contains('ä'));
        assert_eq!(encode(&text, enc).unwrap(), src);
    }

    #[test]
    fn latin1_rejects_unrepresentable_chars() {
        assert!(encode("€", FileEncoding::Latin1).is_err());
    }

    #[test]
    fn invalid_utf8_is_an_error() {
        assert!(decode(&[0x3C, 0xFF, 0x3E]).is_err());
    }
}
