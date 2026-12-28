import multiprocessing


def main():
    multiprocessing.freeze_support()
    import uvicorn
    uvicorn.run('edgenote.app:create_app', factory=True, host='127.0.0.1', port=8765, log_level='warning')


if __name__ == '__main__':
    main()
