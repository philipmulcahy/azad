/* Copyright(c) 2023 Philip Mulcahy. */

import { ScrapeSnapshot } from './scrape';

type ControlPortMessageStatistics = {
    action: 'statistics_update';
    statistics?: Record<string, number>;
    purpose?: string;
}

type ControlPortMessageAuth = {
    action: string;
    authorisation_status: boolean;
}

type ControlPortMessageScrapeState = {
    action: 'scrape_state';
    scrape: ScrapeSnapshot;
}

type ControlPortMessageScrapeRefused = {
    action: 'scrape_refused';
    active_label: string;
    scrape: ScrapeSnapshot;
}

export type ControlPortMessage =
    | ControlPortMessageStatistics
    | ControlPortMessageAuth
    | ControlPortMessageScrapeState
    | ControlPortMessageScrapeRefused;

export interface ControlPort {
    postMessage: (msg: ControlPortMessage) => void;
}
