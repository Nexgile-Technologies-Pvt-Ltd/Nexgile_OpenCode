<?php

use App\Http\Controllers\RepairController;
use Illuminate\Support\Facades\Route;

Route::middleware('auth')->group(function () {
    Route::get('/repairs', [RepairController::class, 'index']);
    Route::get('/repairs/{repair}', [RepairController::class, 'show']);
    Route::put('/repairs/{repair}', [RepairController::class, 'update']);
});
Route::post('/hooks/parts', 'App\Http\Controllers\PartsHook@arrived');
