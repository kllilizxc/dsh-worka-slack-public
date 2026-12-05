import { z } from '@realiz3r/worka-runtime';
export declare const row: z.ZodObject<{
    id: z.ZodString;
    channel: z.ZodString;
    kind: z.ZodString;
    text: z.ZodString;
    read: z.ZodBoolean;
    route: z.ZodString;
    updates: z.ZodArray<z.ZodString>;
}, z.core.$strip>;
export declare const state: z.ZodObject<{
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
}, z.core.$strip>;
export declare const note: import("@realiz3r/worka-runtime").NoteModel<{}, undefined, {}, z.ZodObject<{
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
}, z.core.$strip>, {
    readonly xapp: import("@realiz3r/worka-runtime").BindingDeclaration<"secret", string, boolean>;
    readonly xoxb: import("@realiz3r/worka-runtime").BindingDeclaration<"secret", string, boolean>;
    readonly xoxp: import("@realiz3r/worka-runtime").BindingDeclaration<"secret", string, boolean>;
}>;
