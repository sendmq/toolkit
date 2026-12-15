# Run the Python or Laravel quickstart

Set `SENDMQ_API_KEY` for a disposable workspace with `jobs:write` and `jobs:read`. Set `SENDMQ_TARGET_URL` to a test receiver you control. Each quickstart creates a job, reads its current status, and prints the job ID and status. The initial response may still be pending.

## Python

In a virtual environment install `python -m pip install sendmq`. From the Toolkit root run `python examples/sdk-quickstarts/python.py`.

## Laravel

In a Laravel project install `composer require sendmq/laravel`. From that project run `php /path/to/toolkit/examples/sdk-quickstarts/laravel.php`.

To run the loopback contract tests from the Toolkit root set `SENDMQ_PYTHON` to the virtual environment executable and `SENDMQ_PHP_AUTOLOAD` to the absolute Composer autoloader path, then run `node --test examples/sdk-quickstarts.test.mjs`. Set `SENDMQ_PHP` if your PHP executable is outside `PATH`.
