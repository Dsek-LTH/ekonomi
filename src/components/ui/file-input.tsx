// The hidden input behind a button that opens the browser's file picker: `ref.current?.click()`.

export function FileInput({
  ref,
  accept,
  multiple,
  onFiles,
}: {
  ref: React.Ref<HTMLInputElement>;
  accept: string;
  multiple?: boolean;
  /** Never called with none. */
  onFiles: (files: File[]) => void;
}) {
  return (
    <input
      ref={ref}
      type="file"
      accept={accept}
      multiple={multiple}
      className="hidden"
      onChange={(e) => {
        // Copied first: clearing the input empties its own list. Cleared, so picking the same file again still fires.
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (files.length > 0) onFiles(files);
      }}
    />
  );
}
