//! Finds a font of this computer by the name that a PDF has for it. Only fonts are read, and only when their name is asked for.
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::OnceLock,
};

/// The name without the endings that say nothing: "ABCDEF+Arial-BoldMT" and "Arial Bold" are the same font.
fn key(name: &str) -> String {
    let tagged = name.len() > 7
        && name.as_bytes()[6] == b'+'
        && name.as_bytes()[..6].iter().all(u8::is_ascii_uppercase);
    let all: String = name[if tagged { 7 } else { 0 }..]
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let mut out = String::new();
    let mut rest = all.as_str();
    while let Some(first) = rest.chars().next() {
        let skip = if rest.starts_with("psmt") {
            4
        } else if ["mt", "ps", "regular"].contains(&rest) || (rest == "roman" && !out.ends_with("new")) {
            rest.len()
        } else if ["psbold", "psitalic"].iter().any(|one| rest.starts_with(one)) {
            2
        } else {
            0
        };
        if skip == 0 {
            out.push(first);
        }
        rest = &rest[skip.max(1)..];
    }
    out
}

fn short(b: &[u8], at: usize) -> Option<usize> {
    Some(u16::from_be_bytes(b.get(at..at + 2)?.try_into().ok()?) as usize)
}
fn long(b: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?) as usize)
}
fn part(file: &mut File, at: usize, size: usize) -> Option<Vec<u8>> {
    // No list of names is longer than this.
    if size > 4_000_000 {
        return None;
    }
    file.seek(SeekFrom::Start(at as u64)).ok()?;
    let mut bytes = Vec::new();
    file.take(size as u64).read_to_end(&mut bytes).ok()?;
    (bytes.len() == size).then_some(bytes)
}

/// The names of one font: the one for programs first, then the full one, then family and style.
fn names(table: &[u8]) -> Option<Vec<String>> {
    let (many, texts) = (short(table, 2)?, short(table, 4)?);
    let mut found: HashMap<usize, String> = HashMap::new();
    for i in 0..many {
        let at = 6 + i * 12;
        let (platform, language, id) = (short(table, at)?, short(table, at + 4)?, short(table, at + 6)?);
        if ![1, 2, 4, 6].contains(&id) || !(language == 0x409 || (platform == 1 && language == 0)) {
            continue;
        }
        let from = texts + short(table, at + 10)?;
        let Some(raw) = table.get(from..from + short(table, at + 8)?) else { continue };
        let text = if platform == 1 {
            raw.iter().map(|&c| c as char).collect()
        } else {
            let wide: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
            String::from_utf16_lossy(&wide)
        };
        found.entry(id).or_insert(text);
    }
    let mut all: Vec<String> = [6, 4].iter().filter_map(|id| found.get(id).cloned()).collect();
    if let (Some(family), Some(style)) = (found.get(&1), found.get(&2)) {
        all.push(format!("{family} {style}"));
    }
    Some(all)
}

/// The names of all fonts in a file, which may hold several.
fn names_in(path: &Path) -> Option<Vec<Vec<String>>> {
    let mut file = File::open(path).ok()?;
    let head = part(&mut file, 0, 12)?;
    let starts = if &head[..4] == b"ttcf" {
        let many = long(&head, 8)?.min(200);
        let list = part(&mut file, 12, many * 4)?;
        (0..many).filter_map(|i| long(&list, i * 4)).collect()
    } else {
        vec![0]
    };
    let mut all = Vec::new();
    for start in starts {
        let many = short(&part(&mut file, start, 12)?, 4)?;
        let list = part(&mut file, start + 12, many * 16)?;
        let Some(at) = (0..many).map(|i| i * 16).find(|&at| &list[at..at + 4] == b"name") else { continue };
        let table = part(&mut file, long(&list, at + 8)?, long(&list, at + 12)?)?;
        all.extend(names(&table));
    }
    Some(all)
}

fn folders() -> Vec<PathBuf> {
    let home = |rest: &str, var: &str| std::env::var_os(var).map(|base| Path::new(&base).join(rest));
    if cfg!(target_os = "macos") {
        ["/Library/Fonts", "/System/Library/Fonts"].iter().map(PathBuf::from).chain(home("Library/Fonts", "HOME")).collect()
    } else if cfg!(windows) {
        [home("Fonts", "WINDIR"), home("Microsoft/Windows/Fonts", "LOCALAPPDATA")].into_iter().flatten().collect()
    } else {
        ["/usr/share/fonts", "/usr/local/share/fonts"].iter().map(PathBuf::from).chain(home(".local/share/fonts", "HOME")).collect()
    }
}
fn collect(folder: &Path, deep: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();
    paths.sort();
    for path in paths {
        if path.is_dir() {
            if deep > 0 {
                collect(&path, deep - 1, out);
            }
        } else if path.extension().is_some_and(|e| ["ttf", "otf", "ttc", "otc"].iter().any(|one| e.eq_ignore_ascii_case(one))) {
            out.push(path);
        }
    }
}

/// Which file has the font of a name. A name for programs counts before a longer one that only sounds the same.
fn index(folders: &[PathBuf]) -> HashMap<String, PathBuf> {
    let mut files = Vec::new();
    for folder in folders {
        collect(folder, 3, &mut files);
    }
    let all: Vec<(PathBuf, Vec<Vec<String>>)> = files.into_iter().filter_map(|path| names_in(&path).map(|names| (path, names))).collect();
    let mut found = HashMap::new();
    for nth in 0..3 {
        for (path, fonts) in &all {
            for name in fonts.iter().filter_map(|names| names.get(nth)) {
                let key = key(name);
                if !key.is_empty() {
                    found.entry(key).or_insert_with(|| path.clone());
                }
            }
        }
    }
    found
}

/// The file of the font that a PDF calls `name`.
pub fn find(name: &str) -> Option<Vec<u8>> {
    static KNOWN: OnceLock<HashMap<String, PathBuf>> = OnceLock::new();
    std::fs::read(KNOWN.get_or_init(|| index(&folders())).get(&key(name))?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_font_has_many_spellings() {
        for (a, b) in [("ABCDEF+Arial-BoldMT", "Arial Bold"), ("TimesNewRomanPSMT", "Times New Roman"), ("TimesNewRomanPS-BoldItalicMT", "Times New Roman,BoldItalic"), ("Calibri", "Calibri Regular"), ("Futura-Medium", "Futura Medium")] {
            assert_eq!(key(a), key(b));
        }
        assert_ne!(key("Arial"), key("Arial Narrow"));
        // Letters beyond the usual ones do no harm.
        assert_eq!(key("ÄÖÜ+é"), "");
    }

    #[test]
    fn what_is_no_font_is_passed_over() {
        let folder = std::env::temp_dir().join(format!("lantern-fonts-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("empty.ttf"), b"").unwrap();
        std::fs::write(folder.join("short.ttf"), [0, 1, 0, 0, 0xff, 0xff, 0, 0, 0, 0, 0, 0]).unwrap();
        std::fs::write(folder.join("many.ttc"), [b"ttcf".as_slice(), &[0xff; 8]].concat()).unwrap();
        // A list of names that lies beyond the end of the file.
        let mut far = vec![0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
        far.extend(b"name\0\0\0\0\xff\xff\xff\xf0\xff\xff\xff\xff");
        std::fs::write(folder.join("far.otf"), far).unwrap();
        assert!(index(&[folder.clone(), folder.join("not there")]).is_empty());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    #[cfg(any(target_os = "macos", windows))]
    fn fonts_of_this_computer_are_found() {
        for name in ["ArialMT", "Arial-BoldMT", "TimesNewRomanPSMT", "Georgia", "ABCDEF+Verdana"] {
            let bytes = find(name).unwrap_or_else(|| panic!("{name} is not there"));
            assert!(bytes.len() > 10_000);
        }
        assert!(find("No Such Font").is_none());
        assert!(find("").is_none());
    }
}
