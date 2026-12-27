#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{c_void, CString};
    use std::sync::Mutex;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_IOPM_ASSERTION_LEVEL_ON: u32 = 255;
    const K_IO_RETURN_SUCCESS: i32 = 0;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(
            alloc: *const c_void,
            c_str: *const std::os::raw::c_char,
            encoding: u32,
        ) -> *const c_void;
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOPMAssertionCreateWithName(
            assertion_type: *const c_void,
            assertion_level: u32,
            assertion_name: *const c_void,
            assertion_id: *mut u32,
        ) -> i32;
        fn IOPMAssertionRelease(assertion_id: u32) -> i32;
    }

    static ASSERTION_ID: Mutex<Option<u32>> = Mutex::new(None);

    pub fn set_playback_active(active: bool) -> bool {
        let Ok(mut guard) = ASSERTION_ID.lock() else {
            return false;
        };

        if active {
            if guard.is_some() {
                return true;
            }
            let Ok(kind_c) = CString::new("PreventUserIdleSystemSleep") else {
                return false;
            };
            let Ok(name_c) = CString::new("Zvuk Desktop Audio Playback") else {
                return false;
            };

            unsafe {
                let kind_cf =
                    CFStringCreateWithCString(std::ptr::null(), kind_c.as_ptr(), K_CF_STRING_ENCODING_UTF8);
                let name_cf =
                    CFStringCreateWithCString(std::ptr::null(), name_c.as_ptr(), K_CF_STRING_ENCODING_UTF8);

                let mut id: u32 = 0;
                let res = if !kind_cf.is_null() && !name_cf.is_null() {
                    IOPMAssertionCreateWithName(kind_cf, K_IOPM_ASSERTION_LEVEL_ON, name_cf, &mut id)
                } else {
                    -1
                };

                if !kind_cf.is_null() {
                    CFRelease(kind_cf);
                }
                if !name_cf.is_null() {
                    CFRelease(name_cf);
                }

                if res == K_IO_RETURN_SUCCESS && id != 0 {
                    *guard = Some(id);
                    true
                } else {
                    false
                }
            }
        } else if let Some(id) = guard.take() {
            unsafe { IOPMAssertionRelease(id) == K_IO_RETURN_SUCCESS }
        } else {
            true
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod fallback {
    pub fn set_playback_active(_active: bool) -> bool {
        true
    }
}

/// Prevents idle system sleep on macOS while audio playback is active.
pub fn set_playback_active(active: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        macos::set_playback_active(active)
    }
    #[cfg(not(target_os = "macos"))]
    {
        fallback::set_playback_active(active)
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn macos_power_assertion_roundtrip_succeeds() {
        assert!(set_playback_active(true));
        assert!(set_playback_active(true));
        assert!(set_playback_active(false));
    }
}
