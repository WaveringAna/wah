import type { BlobRef } from "@atproto/api";

export type Config = {
    domain: `https://${string}`;
    clientName: string;
};

export interface PlonkRecord {
    uri: string;
    cid: string;
    value: {
        title: string;
        lang: string;
        code: string;
        createdAt: string;
    };
}

/**
 * AT-Protocol record for `com.lfs-pds.pointer`
 * (pointer to an out-of-band large object)
 */
export interface LfsPointerRecord {
    /** at://… URI of the record in the user’s repo */
    uri: string;

    /** CID (content-addressed hash) of the record itself */
    cid: string;

    /** The actual pointer payload */
    value: {
        /** CID of the object */
        cid: string;

        /** Size of the object, in bytes */
        size: number;

        /** IANA media type, e.g. “video/mp4” */
        mime?: string;

        /** Optional ISO 8601 timestamp of last mutation */
        updatedAt?: string;

        /** Optional ISO 8601 expiry timestamp (if the URL is time-limited) */
        expiresAt?: string;

        /** Optional string of the user/app that created the pointer */
        createdBy?: string;
    };
}

/**
 * AT-Protocol record for `com.lfs-pds.host`
 * (defines where files are stored that lfs-pds.pointers point to)
 */
export interface LfsHostRecord {
    /** at://… URI of the record in the user’s repo */
    uri: string;

    /** CID (content-addressed hash) of the record itself */
    cid: string;

    /** The actual host payload */
    value: {
        /** URI of the host (e.g. ipfs://... or s3://...) */
        uri: string;
    };
}

export interface NkpPetIPFSUpload {
    /** Filename of the object */
    filename: string;
    /** at://… URI of the lfs-pds.pointer record in the user’s repo */
    pointerUri: string;
    /** IANA media type, e.g. “video/mp4” */
    mime: string;
    /** Size of the object, in bytes */
    size: number;
}