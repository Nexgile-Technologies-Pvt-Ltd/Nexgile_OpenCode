/**
 * The first part of a preview's address (SHW-1): two words and a number, such as `brave-otter-41`, so that a person can read
 * it to another one. It is no secret: who opens an address signs in first, whatever its name is.
 *
 * There are more than 100 million, and one is never given twice while its row is there. So that a name that comes back after
 * that gives nobody what the earlier app left in a browser, the door empties the address's storage at a browser's first visit.
 */
import { randomInt } from 'node:crypto'

const FIRST = `able agile airy alert amber ample apt autumn azure balmy bold brave breezy bright brisk bronze calm candid careful cheerful clear clever cobalt copper coral cosmic crisp
curious daring dapper deft eager early earnest easy even fair famous fancy fast festive fine fleet fluent fond fresh friendly gentle giant gifted glad gleaming golden good grand great
green happy hardy helpful honest humble ideal indigo ivory jolly jovial keen kind large level light lively lofty loyal lucid lucky lunar lush major marble mellow merry mighty mint misty
modern modest neat nimble noble novel olive open orange patient plain pleasant polar polite proud quick quiet rapid ready regal robust rosy royal ruby rustic sage scarlet serene sharp
shiny silent silver simple sleek smart smooth snowy social solar solid sonic spry stable steady stellar sturdy sunny super swift teal tidy timely topaz tranquil trusty upbeat valiant
velvet violet vivid warm wise witty worthy young zesty`.split(/\s+/)

const SECOND = `alpaca antelope badger beaver bison bobcat buffalo camel caribou cat cheetah chipmunk cougar coyote crane cricket curlew deer dolphin dove dragonfly eagle egret elk emu falcon
ferret finch firefly flamingo fox gazelle gecko gibbon giraffe goose grouse gull hare hawk hedgehog heron hippo horse hummingbird ibex ibis iguana impala jackal jaguar jay kangaroo
kestrel kingfisher kiwi koala lark lemur leopard lion llama lobster lynx macaw magpie manatee marmot marten meerkat mole moose moth narwhal newt ocelot octopus okapi oriole osprey
ostrich otter owl oyster panda panther parrot partridge pelican penguin pheasant pigeon plover pony porcupine puffin puma quail rabbit raccoon raven reindeer robin salmon sandpiper
seal sparrow squid squirrel starling stork swallow swan tapir tern tiger toucan trout turtle walrus warbler weasel whale wolf wombat woodpecker wren yak zebra`.split(/\s+/)

const pick = <T>(list: readonly T[]): T => list[randomInt(list.length)]!

export const newPreviewName = (): string => `${pick(FIRST)}-${pick(SECOND)}-${randomInt(10, 10_000)}`

/** For the tests of the lists. */
export const PREVIEW_NAME_WORDS = { first: FIRST, second: SECOND } as const
