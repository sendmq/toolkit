<?php

declare(strict_types=1);

use Illuminate\Http\Client\Factory;
use SendMQ\Laravel\Client;

require getenv('SENDMQ_PHP_AUTOLOAD') ?: getcwd() . '/vendor/autoload.php';

$client = new Client(new Factory(), (string) getenv('SENDMQ_API_KEY'), getenv('SENDMQ_API_URL') ?: 'https://sendmq.com');
$job = $client->createJob(['url' => (string) getenv('SENDMQ_TARGET_URL')]);
$result = $client->getJob($job['id']);
echo json_encode(['job_id' => $result['id'], 'status' => $result['status']], JSON_THROW_ON_ERROR), PHP_EOL;
