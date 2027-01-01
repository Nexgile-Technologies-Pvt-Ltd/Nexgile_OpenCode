<?php

namespace App\Console\Commands;

use App\Models\Repair;
use Illuminate\Console\Command;

class ForgetOldRepairs extends Command
{
    protected $signature = 'repairs:forget {--years=10}';

    protected $description = 'Deletes repairs that nobody has to keep any more. The office starts it in January.';

    public function handle(): int
    {
        $this->info(Repair::where('created_at', '<', now()->subYears((int) $this->option('years')))->delete() . ' deleted');

        return self::SUCCESS;
    }
}
