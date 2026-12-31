<?php

/** Used by the templates. */
function short_day(\DateTimeInterface $day): string
{
    return $day->format('j. n.');
}

/** The number that the old card file had. */
function card_number(int $id): string
{
    return 'K' . str_pad((string) $id, 6, '0', STR_PAD_LEFT);
}
