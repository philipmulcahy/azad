/* Copyright(c) 2023 Philip Mulcahy. */

type ControlPortMessagePeriods = {
    action: string;
    periods: number[];
}

type ControlPortMessageAuth = {
    action: string;
    authorisation_status: boolean;
}

type ControlPortMessageScrapeLock = {
    action: 'scrape_refused' | 'scrape_status';
    active_label: string;
}

export type ControlPortMessage =
    | ControlPortMessagePeriods
    | ControlPortMessageAuth
    | ControlPortMessageScrapeLock;

export interface ControlPort {
    postMessage: (msg: ControlPortMessage) => void;
}
