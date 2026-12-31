# 0029. Recorded meetings are written down on our own servers, and then deleted

- Status: Accepted
- Date: 2026-12-23
- Decision: D29
- Decided by: the owner in #850 (transcripts first, then an open speech model that we run ourselves, no outside service, off at first); dev111 for the models and the form it takes, in DRD-14
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/889

## Context

Much of what a team decides is said in a meeting and never written. Knowledge read documents only. DRD-14 (#889) reads the transcripts that Teams and Zoom write (`.vtt`, `.srt`), which needs no model, and recordings that nobody wrote down (`.mp3`, `.m4a`, `.wav`, `.mp4`).

**A recording is personal data, and more than its text is.** It holds the voices of people who may never have heard of Nexgile. In many countries it is a crime to record somebody who did not agree. Telling speakers apart needs a number for each voice, and such numbers are biometric data (GDPR, article 9).

**What exists.** A file is converted in a child process without platform-api's environment (`apps/platform-api/src/knowledge/converter-process.ts`), beside platform-api or in the extract service, which has no database, no storage key and no route to the internet ([0024](0024-old-office-files.md)). Models are fetched by revision and checksum and run on the processor ([0021](0021-search-by-meaning.md)).

**What we measured** (23 December 2026, two threads of a 4-processor machine):

| Recording | Model for the words | Words wrong | Time for a minute of sound |
|---|---|---|---|
| Made-up English meeting, 2 voices, 10 minutes, through the app | Parakeet TDT 0.6B v3 | 1.8 % (28 of 1,533) | 14 s, with the upload |
| The same | Whisper small | 2.9 % (numbers as written) | 27 to 31 s |
| The same | Whisper base | 2.8 % (numbers as written) | not kept |
| Made-up German meeting, 2 voices, 1.6 minutes | Parakeet | 6.1 %, mostly numbers written as digits | the same |
| The same | Whisper small / base | 10.3 % / 12.6 % (numbers as written) | the same |

"Numbers as written": "14 days" for "fourteen days" counts as wrong; Parakeet had 3.3 % and 5.7 % when counted so. It takes 1.4 GB of memory, and 2.0 to 2.1 GB when the recording is longer than a quarter of an hour (measured again for SWI-3). In the first row all 74 turns were there, every word had the right speaker, and no turn began more than a second off.

Who speaks, in 8 minutes each of two real meetings with four people (AMI corpus, CC-BY-4.0):

| Meeting | sherpa-onnx's own grouping | Our grouping (`voices.ts`) |
|---|---|---|
| EN2002b | 54 % of the speaking time right, 40 speakers | 92 % right, 5 speakers |
| IS1009a | 56 % right, 24 speakers | 94.5 % right, 4 speakers |

**Two people who answer each other at once** (SWI-3, December 2026). The model that says who speaks when joins two turns with less than half a second between them. One turn then holds two voices, is like both, and made one person of two: in 30 minutes of a made-up talk everybody was "Speaker 1", and in one of three talks of four minutes. So a turn is also cut where the voice changes after a pause, and its parts are given to the people whom the other turns show. In a noisy room one person sounds like two after a pause, too: the cuts count only where the parts fit the people better by at least 0.1 (cosine, `WORTH_A_CUT`) than when each turn has one person.

| Recording | Speaking time with its person, before | After | How much better the parts fit, in each stretch |
|---|---|---|---|
| Made-up talk, 2 voices, 31 minutes | 53 % (1 speaker) | 98 % (2 speakers) | 0.01, then 0.15 five times |
| Three made-up talks, 2 voices, 4 minutes each | 95 %, 95 %, 53 % (1 speaker) | 95 %, 95 %, 99.5 % | 0.02, 0.02, 0.15 |
| Three made-up talks with two, three and four other voices, 11 to 13 minutes each | 99 % to 100 % | the same lines as before | 0.00 to 0.01 |
| Five real meetings (AMI), 10 to 15 minutes each | 92 % to 99 % | the same lines as before | −0.04 to 0.04 |

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Transcripts only | Nothing | Teams and Zoom meetings with transcription on | Most recordings stay out |
| B. An open model of our own, in the extract service | 733 MB of models in one image, a processor for 12 to 14 s a minute of sound | All recordings, nothing leaves our servers | Mistakes in words and speakers, more in a noisy room |
| C. A speech service of another company | Money for each minute | Better words, little to run | Voices of people who did not agree to it leave our servers |

For the words within B: **Whisper** is the best known, and is known to write sentences that nobody said when it hears silence. **Parakeet TDT 0.6B v3** took half the time, was much more exact in German and about as exact in English (more than half of its 3.3 % are numbers that it writes as digits), and knows 25 European languages.

## Recommendation

A and B, as the owner decided, with Parakeet.

## Decision

A recording is written down by open models in a process of its own, its text takes its place, and it is deleted (2026-12-23).

- **The models** run in `sherpa-onnx-node` 2.0 (Apache-2.0): Parakeet TDT 0.6B v3 (NVIDIA, CC-BY-4.0) for the words; pyannote's segmentation 3.0 (MIT) with WeSpeaker's CAM++ for who speaks when, and WeSpeaker's ResNet34 (both CC-BY-4.0) for whose voice it is. `recordings/model.ts` has their revisions and checksums.
- **Where.** In the extract service from the image `knowledge-extract` (`--build-arg SPEECH=parakeet`), without a network. A developer's machine does it in a child process after `bun run models:fetch-speech`. Without the models an upload answers 415, `details.reason` `cannot_write_down_here`.
- **The person who uploads says that everyone in it agreed.** Without that the server refuses the upload (422 `recording_not_agreed`). Who said so and when stands beside the file and in the audit log.
- **Nobody opens a recording before its text is there**, because nothing could look for personal data in it yet. The text then goes the way of every file: secrets are hidden, personal data is found.
- **How long.** The recording is deleted right after its text is stored. An organisation can choose to keep recordings; then whoever may read the text may hear them, and a person can delete each. One that nobody wrote down is deleted after 7 days.
- **The numbers of the voices exist in the memory of that process and nowhere else.** We do not recognise a person from one meeting to the next. People name "Speaker 1" by hand.
- **No picture of a video is opened.** The container and its sound are decoded in JavaScript, so a crafted file meets no native code there; the native library gets numbers only.
- **Off until an operator turns it on**, for each organisation: the flag `specs.knowledge_recordings`.

## Consequences

- No environment of ours can offer it yet: staging converts in `process` mode, without the models. It needs the extract service from `knowledge-extract`, with 2.6 GB of memory for a recording. The image is 2.6 GB.
- An hour of meeting takes 12 to 14 minutes on two processors. One instance writes down one recording at a time, five minutes at a time, and other work goes first.
- It takes at most 480 MB and 3 hours a recording, and 20 that wait for each organisation.
- Mistakes stay: every such file says that a computer wrote it down, to people and to agents. People can name the speakers but not correct the words yet.
- Chinese, Japanese, Arabic, Hindi and the other languages outside those 25 are not written down. Their transcripts (`.vtt`, `.srt`) are read.
- HE-AAC ("AAC+"), which some old telephones record, was not tried with a real file.
- The library's package has a speech synthesiser inside, which we do not use. Since version 2.0 it comes without espeak-ng (GPL); we looked for it in the library that we ship. `licenses:check` lists the package's libraries from `scripts/licenses/binaries.json`: look again when its version changes.
- Before the flag is on for a customer: a data-protection assessment of the processing of voices, by whoever runs the service, and the trial with a real Teams recording in #1104.

## Issues this unblocks

None waits for it.

## Until accepted

Recordings are refused, as before. (Off at first anyway, so nothing waited.)

## How to revisit

Another model for the words goes into `recordings/model.ts` and `engine.ts`; `speech-models.test.ts` hears a meeting of half a minute with the real models. Measure with a made-up meeting of ten minutes whose words are known, and with real ones of the AMI corpus for who speaks: a synthetic voice is too easy for that. Change `SAME` in `voices.ts` only with real meetings.
