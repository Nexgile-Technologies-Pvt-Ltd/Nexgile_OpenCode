/** In a file of its own: the lists need it, and with the line under a document's name they would load the whole text editor first. */
import { useEffect, useLayoutEffect } from 'react'

/** Before the browser draws; on a server, where nothing is drawn, React asks for the other one. */
export const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
