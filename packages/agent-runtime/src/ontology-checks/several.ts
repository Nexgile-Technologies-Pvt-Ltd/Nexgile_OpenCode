/**
 * The numbers of a map that are counted over several sources (#2462), for its checks. What puts their rows together (`@nexgile/data-across/check`) brings a database program of its own, so it is loaded
 * only when a map has such a number.
 */
import type { AskSeveral } from '@nexgile/agent-ontology/checks'

export const askSeveral: AskSeveral = (given) => {
  let loading: Promise<ReturnType<AskSeveral>> | undefined
  const ask = (): Promise<ReturnType<AskSeveral>> => (loading ??= import('@nexgile/data-across/check').then((loaded) => loaded.askSeveral(given)))
  return {
    today: given.today,
    part: async (question) => (await ask()).part(question),
    rates: async (question) => (await ask()).rates(question),
    firstDay: async (at) => (await ask()).firstDay(at),
  }
}
