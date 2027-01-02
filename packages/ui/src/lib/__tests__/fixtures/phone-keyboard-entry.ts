import { installAboveKeyboard } from '../../above-keyboard'
import { installAsTyped } from '../../as-typed'
import { installPulledDown } from '../../pulled-down'

installAboveKeyboard()
installAsTyped()
installPulledDown()
;(window as unknown as { isReady: boolean }).isReady = true
