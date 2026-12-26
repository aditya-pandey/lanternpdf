/// `Some(value).contains(&value)`, the one method dirs-sys calls.
pub trait OptionExt<T> {
    fn contains(&self, value: &T) -> bool
    where
        T: PartialEq;
}

impl<T> OptionExt<T> for Option<T> {
    fn contains(&self, value: &T) -> bool
    where
        T: PartialEq,
    {
        self.as_ref() == Some(value)
    }
}
