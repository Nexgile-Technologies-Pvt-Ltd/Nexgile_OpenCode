<?php

namespace App\Models;

use App\Support\Sums;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;

class Repair extends Model
{
    protected $fillable = ['plate', 'owner_email', 'state', 'cents', 'mechanic_id'];

    protected static function booted(): void
    {
        static::updated(fn (Repair $repair) => $repair->state === 'done' && event('repair.done', $repair));
    }

    public function scopeOpen(Builder $query): Builder
    {
        return $query->where('state', '!=', 'done');
    }

    public function getSumAttribute(): string
    {
        return Sums::write($this->cents);
    }

    public function setPlateAttribute(string $plate): void
    {
        $this->attributes['plate'] = strtoupper(preg_replace('/\s+/', ' ', trim($plate)));
    }

    public function daysInGarage(): int
    {
        return (int) $this->created_at->diffInDays($this->updated_at);
    }
}
