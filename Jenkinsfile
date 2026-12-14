pipeline {
    agent any

    environment {
        IMAGE_NAME     = 'automated-website-health-checker'
        CONTAINER_NAME = "health-checker-${env.BUILD_NUMBER}"
        HOST_PORT      = '5050'
        PYTHON_CMD     = 'python'
        APP_DIR        = 'automated-website-health-checker'
        VENV_DIR       = '.venv'
    }

    options {
        timestamps()
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '10'))
    }

    stages {
        stage('1. GitHub Checkout') {
            steps {
                echo 'Checking out source code from GitHub...'
                checkout scm
            }
        }

        stage('2. Python Dependency Installation') {
            steps {
                dir("${env.APP_DIR}") {
                    bat '''
                        if not exist %VENV_DIR% (
                            %PYTHON_CMD% -m venv %VENV_DIR%
                        )
                        call %VENV_DIR%\\Scripts\\activate.bat
                        python -m pip install --upgrade pip
                        pip install -r requirements.txt
                    '''
                }
            }
        }

        stage('3. Application Validation') {
            steps {
                dir("${env.APP_DIR}") {
                    bat '''
                        call %VENV_DIR%\\Scripts\\activate.bat
                        python -m py_compile app.py health_checker.py scheduler.py database.py
                        if not exist reports mkdir reports
                        if not exist instance mkdir instance
                    '''
                }
            }
        }

        stage('4. Automated Unit Testing') {
            steps {
                dir("${env.APP_DIR}") {
                    bat '''
                        call %VENV_DIR%\\Scripts\\activate.bat
                        pytest -v --junitxml=reports\\junit-results.xml
                    '''
                }
            }
        }

        stage('5. Docker Image Build') {
            steps {
                bat '''
                    docker build -t %IMAGE_NAME%:%BUILD_NUMBER% -t %IMAGE_NAME%:latest .
                '''
            }
        }

        stage('6. Docker Container Execution') {
            steps {
                bat '''
                    docker rm -f %CONTAINER_NAME% 2>nul || exit /b 0
                    docker run -d --name %CONTAINER_NAME% -p %HOST_PORT%:5000 -v "%WORKSPACE%\\%APP_DIR%\\instance:/app/instance" -v "%WORKSPACE%\\%APP_DIR%\\reports:/app/reports" %IMAGE_NAME%:%BUILD_NUMBER%
                    timeout /t 5 /nobreak >nul
                    curl -f http://localhost:%HOST_PORT%/api/health
                '''
            }
        }

        stage('7. Health Checker Execution') {
            steps {
                bat '''
                    docker exec %CONTAINER_NAME% python health_checker.py --run-once
                '''
            }
        }

        stage('8. Report Archiving') {
            steps {
                archiveArtifacts artifacts: "${APP_DIR}/reports/*.csv, ${APP_DIR}/reports/*.xml", fingerprint: true, allowEmptyArchive: false
                junit allowEmptyResults: true, testResults: "${APP_DIR}/reports/junit-results.xml"
            }
        }
    }

    post {
        always {
            bat '''
                docker stop %CONTAINER_NAME% 2>nul || exit /b 0
                docker rm %CONTAINER_NAME% 2>nul || exit /b 0
            '''
        }
    }
}
