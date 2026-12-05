import { z } from '@realiz3r/worka-runtime';
import { note } from './model';
export { note };
export declare const inbox: import("@realiz3r/worka-runtime").NoteOperation<undefined, z.ZodObject<{
    selected: z.ZodArray<z.ZodString>;
    threads: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        channel: z.ZodString;
        kind: z.ZodString;
        text: z.ZodString;
        read: z.ZodBoolean;
        route: z.ZodString;
        updates: z.ZodArray<z.ZodString>;
    }, z.core.$strip>>;
}, z.core.$strip>, "query">;
export declare const select: import("@realiz3r/worka-runtime").NoteOperation<z.ZodObject<{
    selected: z.ZodArray<z.ZodString>;
}, z.core.$strip>, undefined, "mutation">;
export declare const handle: import("@realiz3r/worka-runtime").NoteOperation<z.ZodObject<{
    id: z.ZodString;
    route: z.ZodEnum<{
        context: "context";
        dispatch: "dispatch";
        read: "read";
        skip: "skip";
    }>;
}, z.core.$strip>, undefined, "mutation">;
export declare const connection: import("@realiz3r/worka-runtime").NoteOperation<z.ZodObject<{
    method: z.ZodEnum<{
        catalog: "catalog";
        demoFollow: "demoFollow";
        demoHandle: "demoHandle";
        demoSelect: "demoSelect";
        demoSnapshot: "demoSnapshot";
        diagnose: "diagnose";
        handle: "handle";
        pause: "pause";
        refresh: "refresh";
        select: "select";
        setup: "setup";
        snapshot: "snapshot";
        start: "start";
    }>;
    group: z.ZodOptional<z.ZodEnum<{
        app: "app";
        read: "read";
    }>>;
    channels: z.ZodOptional<z.ZodArray<z.ZodString>>;
    id: z.ZodOptional<z.ZodString>;
    route: z.ZodOptional<z.ZodEnum<{
        context: "context";
        dispatch: "dispatch";
        read: "read";
        skip: "skip";
    }>>;
}, z.core.$strip>, z.ZodAny, "action">;
