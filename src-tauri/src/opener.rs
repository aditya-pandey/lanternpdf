//! Which app opens PDFs on this computer, and how Lantern PDF becomes that one. The person always has the last word.

/// Whether a PDF that is opened anywhere comes here.
pub fn is_ours() -> bool {
    system::is_ours()
}

/// Resolves to what the person still has to do, or to nothing when it is done or was declined.
pub fn make_ours() -> Result<Option<&'static str>, String> {
    system::make_ours()
}

#[cfg(target_os = "macos")]
mod system {
    use block2::RcBlock;
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
    use std::{ffi::CStr, sync::mpsc, time::Duration};

    /// Nothing is owned here but what `Retained` holds. Every object lives until the end of the function that asked for it.
    type Object = Option<Retained<AnyObject>>;

    fn text(object: &AnyObject) -> String {
        unsafe {
            let bytes: *const std::ffi::c_char = msg_send![object, UTF8String];
            if bytes.is_null() { String::new() } else { CStr::from_ptr(bytes).to_string_lossy().into_owned() }
        }
    }

    fn words(text: &CStr) -> Object {
        unsafe { msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()] }
    }

    fn kind(of: &CStr) -> Object {
        let of = words(of)?;
        unsafe { msg_send![class!(UTType), typeWithFilenameExtension: &*of] }
    }

    fn workspace() -> Object {
        unsafe { msg_send![class!(NSWorkspace), sharedWorkspace] }
    }

    fn id(bundle: &AnyObject) -> Option<String> {
        let id: Object = unsafe { msg_send![bundle, bundleIdentifier] };
        id.map(|id| text(&id))
    }

    /// The app that opens this kind of file now.
    pub fn opens(ending: &CStr) -> Option<String> {
        unsafe {
            let (kind, workspace) = (kind(ending)?, workspace()?);
            let app: Object = msg_send![&*workspace, URLForApplicationToOpenContentType: &*kind];
            let bundle: Object = msg_send![class!(NSBundle), bundleWithURL: &*app?];
            id(&*bundle?)
        }
    }

    pub fn is_ours() -> bool {
        let me: Object = unsafe { msg_send![class!(NSBundle), mainBundle] };
        let me = me.and_then(|me| id(&me));
        me.is_some() && me == opens(c"pdf")
    }

    /// Asks macOS, which may ask the person. That can take as long as they like.
    pub fn hand_over(ending: &CStr, app: &AnyObject) -> Result<(), String> {
        let (Some(kind), Some(workspace)) = (kind(ending), workspace()) else { return Err("macOS does not know this kind of file.".into()) };
        let (say, hear) = mpsc::channel();
        let done = RcBlock::new(move |error: *mut AnyObject| {
            let fault = unsafe { error.as_ref() }.map(|error| {
                let said: Object = unsafe { msg_send![error, localizedDescription] };
                said.map(|said| text(&said)).unwrap_or_default()
            });
            let _ = say.send(fault);
        });
        unsafe {
            let _: () = msg_send![&*workspace, setDefaultApplicationAtURL: app, toOpenContentType: &*kind, completionHandler: &*done];
        }
        match hear.recv_timeout(Duration::from_secs(600)) {
            Ok(None) => Ok(()),
            Ok(Some(fault)) => Err(fault),
            Err(_) => Err("macOS did not answer.".into()),
        }
    }

    pub fn make_ours() -> Result<Option<&'static str>, String> {
        let app: Object = unsafe {
            let me: Object = msg_send![class!(NSBundle), mainBundle];
            me.and_then(|me| msg_send![&*me, bundleURL])
        };
        let app = app.ok_or("macOS does not say where this app is.")?;
        let path: Object = unsafe { msg_send![&*app, path] };
        // macOS runs a freshly downloaded app from a hidden place that is gone after a restart.
        if path.is_some_and(|path| text(&path).contains("/AppTranslocation/")) {
            return Err("Move Lantern PDF to your Applications folder and open it from there. Then set it as default.".into());
        }
        match hand_over(c"pdf", &app) {
            Ok(()) => Ok(None),
            // "Keep" in the question of macOS arrives as a fault as well.
            Err(_) if !is_ours() => Ok(Some("Nothing was changed. In Finder you can also select a PDF, press Command-I, choose Lantern PDF under Open with, then Change All.")),
            Err(_) => Ok(None),
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn macos_says_what_opens_a_pdf() {
            assert!(opens(c"pdf").is_some());
            assert!(!is_ours(), "a test is not the app");
        }

        /// Goes all the way to macOS and back with an app that does not exist and a kind of file that nobody has, so nothing changes.
        #[test]
        fn a_refusal_comes_back() {
            let nowhere = words(c"/nowhere/Lantern PDF test.app").unwrap();
            let nowhere: Object = unsafe { msg_send![class!(NSURL), fileURLWithPath: &*nowhere] };
            assert!(hand_over(c"lanternpdf-test-kind", &nowhere.unwrap()).is_err());
            assert_eq!(opens(c"lanternpdf-test-kind"), None);
        }
    }
}

/// Windows lets only the person choose. The installer registers the app (`windows/hooks.nsh`), and this opens the right page.
#[cfg(windows)]
mod system {
    use std::process::Command;

    /// As in `windows/hooks.nsh`.
    const OURS: &str = "LanternPDF.pdf";
    const NAME_OF_THE_KIND: u32 = 20;

    #[link(name = "shlwapi")]
    unsafe extern "system" {
        fn AssocQueryStringW(flags: u32, what: u32, of: *const u16, more: *const u16, out: *mut u16, length: *mut u32) -> i32;
    }

    /// The name under which the app that opens this kind of file is registered.
    pub fn opens(ending: &str) -> Option<String> {
        let of: Vec<u16> = ending.encode_utf16().chain([0]).collect();
        let mut out = [0u16; 260];
        let mut length = out.len() as u32;
        let fault = unsafe { AssocQueryStringW(0, NAME_OF_THE_KIND, of.as_ptr(), std::ptr::null(), out.as_mut_ptr(), &mut length) };
        // The length counts the zero at the end.
        (fault == 0 && length > 0).then(|| String::from_utf16_lossy(&out[..length as usize - 1]))
    }

    /// The second name is the one Windows makes up when somebody looks for the program by hand.
    fn ours(name: &str) -> bool {
        name.eq_ignore_ascii_case(OURS) || name.eq_ignore_ascii_case(r"Applications\lantern-pdf.exe")
    }

    pub fn is_ours() -> bool {
        opens(".pdf").is_some_and(|name| ours(&name))
    }

    pub fn make_ours() -> Result<Option<&'static str>, String> {
        // Its exit code says nothing, so nobody waits for it.
        Command::new("explorer.exe").arg("ms-settings:defaultapps?registeredAppUser=Lantern%20PDF").spawn().map_err(|e| e.to_string())?;
        Ok(Some("Windows Settings is open. Choose Set default there, or choose Lantern PDF for .pdf."))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn windows_says_what_opens_a_file() {
            assert_eq!(opens(".exe").as_deref(), Some("exefile"));
            assert_ne!(opens(".lanternpdf-test-kind"), opens(".exe"));
            assert!(ours("LanternPDF.pdf") && !ours("exefile"));
            assert!(!is_ours());
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    pub fn is_ours() -> bool {
        true
    }
    pub fn make_ours() -> Result<Option<&'static str>, String> {
        Ok(None)
    }
}
