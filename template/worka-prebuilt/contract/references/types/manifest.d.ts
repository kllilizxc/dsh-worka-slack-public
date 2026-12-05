export declare const manifest: {
    display_information: {
        name: string;
    };
    features: {
        bot_user: {
            display_name: string;
        };
    };
    oauth_config: {
        scopes: {
            bot: string[];
            user: string[];
        };
    };
    settings: {
        socket_mode_enabled: boolean;
        event_subscriptions: {
            bot_events: string[];
            user_events: string[];
        };
    };
};
