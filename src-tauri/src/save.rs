//! Writing finished files. Plain std, so `npm run test:rust` can check it without building the app.
use std::{
    fs::{self, File, Metadata},
    io::{self, Write},
    path::Path,
    sync::atomic::{AtomicU32, Ordering},
};

/// Writes elsewhere first, then swaps, so a failed save never leaves half a file or touches a neighbour.
pub fn write_whole(target: &Path, bytes: &[u8]) -> Result<(), String> {
    // The system's own temporary folder is on the same disk nearly always. For another disk, write beside the target.
    let beside = target.parent().map(Path::to_path_buf).unwrap_or_default();
    write_through(&std::env::temp_dir(), target, bytes)
        .or_else(|_| write_through(&beside, target, bytes))
        .map_err(|e| e.to_string())
}

fn write_through(folder: &Path, target: &Path, bytes: &[u8]) -> io::Result<()> {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let n = COUNT.fetch_add(1, Ordering::Relaxed);
    let partial = folder.join(format!(".lantern-pdf-{}-{n}", std::process::id()));
    // `create_new` refuses to open anything that is already there.
    let mut file = File::create_new(&partial)?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .and_then(|_| fs::rename(&partial, target))
        .inspect_err(|_| {
            let _ = fs::remove_file(&partial);
        })
}

/// Saves as "Report.pdf", or as "Report (2).pdf" when something else has that name.
/// A file with the very same bytes got there in an earlier try, so another copy would only be in the way.
pub fn save_new(folder: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    let stem = name.strip_suffix(".pdf").unwrap_or(name);
    let mut target = folder.join(format!("{stem}.pdf"));
    let mut n = 2;
    while let Ok(there) = target.symlink_metadata() {
        if there.is_file() && there.len() == bytes.len() as u64 && fs::read(&target).is_ok_and(|b| b == bytes) {
            return Ok(());
        }
        target = folder.join(format!("{stem} ({n}).pdf"));
        n += 1;
    }
    write_whole(&target, bytes)
}

/// What the disk itself calls a file. It stays the same when the file is renamed or moved.
#[cfg(unix)]
pub fn identity(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(path).ok().map(|m| (m.dev(), m.ino()))
}
#[cfg(not(unix))]
pub fn identity(_: &Path) -> Option<(u64, u64)> {
    None
}

/// True when both paths lead to one file on disk, whatever the spelling or links in between.
pub fn same_file(a: &Path, b: &Path) -> bool {
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(x), Ok(y)) => same(a, &x, b, &y),
        _ => false,
    }
}
#[cfg(unix)]
fn same(_: &Path, x: &Metadata, _: &Path, y: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    (x.dev(), x.ino()) == (y.dev(), y.ino())
}
#[cfg(not(unix))]
fn same(a: &Path, _: &Metadata, b: &Path, _: &Metadata) -> bool {
    matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lantern-pdf-test-{}-{name}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn names(dir: &Path) -> Vec<String> {
        let mut all: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        all.sort();
        all
    }

    #[test]
    fn replaces_only_the_target() {
        let dir = folder("target");
        fs::write(dir.join("a.pdf"), "old").unwrap();
        fs::write(dir.join("a.pdf.partial"), "somebody's file").unwrap();
        write_whole(&dir.join("a.pdf"), b"new").unwrap();
        assert_eq!(fs::read(dir.join("a.pdf")).unwrap(), b"new");
        assert_eq!(fs::read(dir.join("a.pdf.partial")).unwrap(), b"somebody's file");
        assert_eq!(names(&dir), ["a.pdf", "a.pdf.partial"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_save_leaves_nothing_behind() {
        let dir = folder("failed");
        assert!(write_whole(&dir.join("missing").join("a.pdf"), b"x").is_err());
        assert!(names(&dir).is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn beside_the_target_works_too() {
        let dir = folder("beside");
        write_through(&dir, &dir.join("a.pdf"), b"x").unwrap();
        assert_eq!(names(&dir), ["a.pdf"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn long_names_are_saved() {
        let dir = folder("long");
        let name = format!("{}.pdf", "n".repeat(251));
        write_whole(&dir.join(&name), b"x").unwrap();
        assert_eq!(names(&dir), [name]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let dir = folder("taken");
        fs::write(dir.join("a.pdf"), "").unwrap();
        fs::write(dir.join("a (2).pdf"), "").unwrap();
        save_new(&dir, "a.pdf", b"x").unwrap();
        save_new(&dir, "b.pdf", b"x").unwrap();
        assert_eq!(names(&dir), ["a (2).pdf", "a (3).pdf", "a.pdf", "b.pdf"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_second_try_makes_no_copies() {
        let dir = folder("again");
        // The first try stopped after one of three files. "b 2.pdf" is something else of the same length.
        fs::write(dir.join("b 1.pdf"), "one").unwrap();
        fs::write(dir.join("b 2.pdf"), "her").unwrap();
        for _ in 0..2 {
            for (name, bytes) in [("b 1.pdf", "one"), ("b 2.pdf", "two"), ("b 3.pdf", "three")] {
                save_new(&dir, name, bytes.as_bytes()).unwrap();
            }
        }
        assert_eq!(names(&dir), ["b 1.pdf", "b 2 (2).pdf", "b 2.pdf", "b 3.pdf"]);
        assert_eq!(fs::read(dir.join("b 2.pdf")).unwrap(), b"her");
        assert_eq!(fs::read(dir.join("b 2 (2).pdf")).unwrap(), b"two");
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_source_is_known_after_a_rename() {
        let dir = folder("renamed");
        fs::write(dir.join("Lease.pdf"), "x").unwrap();
        let opened = identity(&dir.join("Lease.pdf"));
        fs::rename(dir.join("Lease.pdf"), dir.join("Lease 2026.pdf")).unwrap();
        fs::write(dir.join("Lease.pdf"), "y").unwrap();
        assert!(opened.is_some());
        assert_eq!(identity(&dir.join("Lease 2026.pdf")), opened);
        assert_ne!(identity(&dir.join("Lease.pdf")), opened);
        assert_eq!(identity(&dir.join("new.pdf")), None);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_source_is_known_by_any_path() {
        let dir = folder("same");
        fs::write(dir.join("Lease.pdf"), "x").unwrap();
        fs::write(dir.join("other.pdf"), "x").unwrap();
        assert!(same_file(&dir.join("Lease.pdf"), &dir.join(".").join("Lease.pdf")));
        assert!(!same_file(&dir.join("Lease.pdf"), &dir.join("other.pdf")));
        assert!(!same_file(&dir.join("Lease.pdf"), &dir.join("new.pdf")));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("Lease.pdf"), dir.join("link.pdf")).unwrap();
            assert!(same_file(&dir.join("link.pdf"), &dir.join("Lease.pdf")));
        }
        #[cfg(target_os = "macos")]
        assert!(same_file(&dir.join("lease.PDF"), &dir.join("Lease.pdf")));
        fs::remove_dir_all(dir).unwrap();
    }
}
