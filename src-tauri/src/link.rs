//! Links in a file open in the person's own browser or mail program. Everything else a link could start stays shut.
use std::process::Command;

/// Whether an address leads to the web or to mail. `open` would also start programs and open files.
pub fn is_web(url: &str) -> bool {
    let Some((scheme, rest)) = url.split_once(':') else { return false };
    let known = match scheme.to_ascii_lowercase().as_str() {
        "http" | "https" => rest.starts_with("//") && rest.len() > 2,
        "mailto" => !rest.is_empty(),
        _ => false,
    };
    known && !url.chars().any(|c| c.is_control() || c.is_whitespace())
}

pub fn open(url: &str) -> Result<(), String> {
    if !is_web(url) {
        return Err("This link does not lead to the web.".into());
    }
    // No shell takes part, so nothing in the address is read as a command.
    #[cfg(target_os = "macos")]
    let mut opener = Command::new("/usr/bin/open");
    #[cfg(windows)]
    let mut opener = {
        let mut rundll = Command::new("rundll32.exe");
        rundll.arg("url.dll,FileProtocolHandler");
        rundll
    };
    #[cfg(not(any(target_os = "macos", windows)))]
    let mut opener = Command::new("xdg-open");
    let done = opener.arg(url).status().map_err(|e| e.to_string())?;
    if done.success() { Ok(()) } else { Err("Nothing here opens this link.".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_and_mail_open() {
        for url in ["https://example.org/a?b=1&c=2#d", "HTTP://EXAMPLE.ORG", "mailto:harbour@example.org"] {
            assert!(is_web(url), "{url}");
        }
    }

    #[test]
    fn nothing_else_does() {
        for url in ["file:///etc/passwd", "/Applications/Calculator.app", "-a Calculator", "javascript:alert(1)", "x-apple.systempreferences:com.apple", "https:evil", "https://", "mailto:", "", "https://a b", "https://a\n-a", " https://a", "http\u{0}://a", "smb://server/share"] {
            assert!(!is_web(url), "{url:?}");
            assert!(open(url).is_err(), "{url:?}");
        }
    }
}
