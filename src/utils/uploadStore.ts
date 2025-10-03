export type PendingUpload = {
    uploadId: string;
    buf: Uint8Array;
    filename: string;
    mime: string;
};

// In-memory store that maps OAuth state strings → pending file uploads.
// Files are held only until the user finishes authenticating, then removed.
export const uploadStore = new Map<string, PendingUpload>(); 